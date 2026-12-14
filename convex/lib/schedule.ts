import { internal } from '../_generated/api'
import type { Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { getClockSettings } from './clock'

// MoneyPot's one scheduled job waits for the next due event. Payout
// deadlines and room times join this list with their requirements.

export type DueEvent =
  | { kind: 'autoCancel'; at: number; groupId: Id<'groups'> }
  | { kind: 'reminder'; at: number; roundId: Id<'rounds'> }

/** The earliest event that hasn't happened yet, in MoneyPot time. */
export async function nextEvent(ctx: QueryCtx): Promise<DueEvent | null> {
  const group = await ctx.db
    .query('groups')
    .withIndex('by_status_cancelsAt', (q) => q.eq('status', 'joining'))
    .first()
  // Rounds with no reminder waiting have no remindAt, which sorts before 0.
  const round = await ctx.db
    .query('rounds')
    .withIndex('by_remindAt', (q) => q.gte('remindAt', 0))
    .first()
  const events: DueEvent[] = []
  if (group !== null) events.push({ kind: 'autoCancel', at: group.cancelsAt, groupId: group._id })
  if (round !== null) events.push({ kind: 'reminder', at: round.remindAt!, roundId: round._id })
  return events.sort((a, b) => a.at - b.at)[0] ?? null
}

/**
 * Points the job at the next event. Call it after any change that adds, moves
 * or removes an event, and after the demo clock changes.
 */
export async function scheduleNextEvent(ctx: MutationCtx) {
  const row = await ctx.db.query('scheduledJob').unique()
  const event = await nextEvent(ctx)
  const { offsetMs } = await getClockSettings(ctx)
  // The job waits on the real server clock, without the demo offset.
  const runAt = event && event.at - offsetMs

  const job = row && (await ctx.db.system.get('_scheduled_functions', row.jobId))
  const waiting = job?.state.kind === 'pending'
  if (waiting && row!.runAt === runAt) return

  if (waiting) await ctx.scheduler.cancel(row!.jobId)
  if (row !== null) await ctx.db.delete('scheduledJob', row._id)
  if (runAt === null) return
  const jobId = await ctx.scheduler.runAt(runAt, internal.events.runJob, {})
  await ctx.db.insert('scheduledJob', { jobId, runAt })
}
