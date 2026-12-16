import { internal } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { getClockSettings } from './clock'

// MoneyPot's one scheduled job waits for the next due event.

export type DueEvent =
  // Every round not yet processed that's due at this moment, in any group.
  | { kind: 'payoutDeadline'; at: number }
  | { kind: 'autoCancel'; at: number; groupId: Id<'groups'> }
  | { kind: 'reminder'; at: number; roundId: Id<'rounds'> }
  // SR6 (Announcement Room)
  | { kind: 'roomOpen'; at: number; roundId: Id<'rounds'> }
  | { kind: 'roomClose'; at: number; roundId: Id<'rounds'> }

/**
 * The earliest event that hasn't happened yet, in MoneyPot time. At the same
 * moment, a payout deadline comes first.
 */
export async function nextEvent(ctx: QueryCtx): Promise<DueEvent | null> {
  const due = await ctx.db
    .query('rounds')
    .withIndex('by_processedAt_dueAt', (q) => q.eq('processedAt', undefined))
    .first()
  const group = await ctx.db
    .query('groups')
    .withIndex('by_status_cancelsAt', (q) => q.eq('status', 'joining'))
    .first()
  // Rounds with no reminder waiting have no remindAt, which sorts before 0.
  const round = await ctx.db
    .query('rounds')
    .withIndex('by_remindAt', (q) => q.gte('remindAt', 0))
    .first()
  const opening = await ctx.db
    .query('rounds')
    .withIndex('by_roomOpensAt', (q) => q.gte('roomOpensAt', 0))
    .first()
  const closing = await ctx.db
    .query('rounds')
    .withIndex('by_roomClosesAt', (q) => q.gte('roomClosesAt', 0))
    .first()
  // Listed first, so a payout deadline wins a tie (the sort keeps this order).
  const events: DueEvent[] = []
  if (due !== null) events.push({ kind: 'payoutDeadline', at: due.dueAt })
  if (group !== null) events.push({ kind: 'autoCancel', at: group.cancelsAt, groupId: group._id })
  if (round !== null) events.push({ kind: 'reminder', at: round.remindAt!, roundId: round._id })
  if (closing !== null) events.push({ kind: 'roomClose', at: closing.roomClosesAt!, roundId: closing._id })
  if (opening !== null) events.push({ kind: 'roomOpen', at: opening.roomOpensAt!, roundId: opening._id })
  return events.sort((a, b) => a.at - b.at)[0] ?? null
}

// The saved job and its state. A mutation the job is running sees its own job
// as still pending, and Convex refuses to let it cancel itself, so that one
// doesn't count as waiting.
async function currentJob(ctx: MutationCtx) {
  const row = await ctx.db.query('scheduledJob').unique()
  const state = row && (await ctx.db.system.get('_scheduled_functions', row.jobId))?.state.kind
  const { scheduledFunctionId } = await ctx.meta.getRequestMetadata()
  return {
    row,
    waiting: state === 'pending' && row!.jobId !== scheduledFunctionId,
    active: state === 'pending' || state === 'inProgress',
  }
}

type CurrentJob = Awaited<ReturnType<typeof currentJob>>

const isCheckingCards = ({ row, active }: CurrentJob, dueAt: number) => active && row!.cardCheckFor === dueAt

async function replaceJob(ctx: MutationCtx, { row, waiting }: CurrentJob, next: Omit<Doc<'scheduledJob'>, '_id' | '_creationTime'> | null) {
  if (waiting) await ctx.scheduler.cancel(row!.jobId)
  if (row !== null) await ctx.db.delete('scheduledJob', row._id)
  if (next !== null) await ctx.db.insert('scheduledJob', next)
}

/**
 * Points the job at the next event. Call it after any change that adds, moves
 * or removes an event, and after the demo clock changes.
 */
export async function scheduleNextEvent(ctx: MutationCtx) {
  const event = await nextEvent(ctx)
  const current = await currentJob(ctx)
  // The card check runs the payout deadline, then schedules what follows.
  if (event?.kind === 'payoutDeadline' && isCheckingCards(current, event.at)) return
  const { offsetMs } = await getClockSettings(ctx)
  // The job waits on the real server clock, without the demo offset.
  const runAt = event && event.at - offsetMs
  if (current.waiting && current.row!.runAt === runAt) return
  await replaceJob(
    ctx,
    current,
    runAt === null ? null : { jobId: await ctx.scheduler.runAt(runAt, internal.events.runJob, {}), runAt },
  )
}

/**
 * Starts the card check for a payout deadline, unless it's already running. If
 * it fails (for example, Stripe is down), the safety check starts it again.
 */
export async function startCardCheck(ctx: MutationCtx, dueAt: number) {
  const current = await currentJob(ctx)
  if (isCheckingCards(current, dueAt)) return
  const jobId = await ctx.scheduler.runAfter(0, internal.paymentsActions.checkCardsAtDeadline, { dueAt })
  await replaceJob(ctx, current, { jobId, runAt: Date.now(), cardCheckFor: dueAt })
}
