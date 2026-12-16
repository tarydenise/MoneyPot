import { ConvexError } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { moveMoney } from './money'
import { notify } from './notify'
import { reminderAt, roomOpensAt } from './time'

// The contribution rules shared by wallet and card payments.

/** How a contribution was paid, and whether autopay paid it. */
export type ContributionPayment = ({ source: 'wallet' } | { source: 'card'; cardPaymentId: Id<'cardPayments'> }) & {
  autopay?: boolean
}

/** The rounds due at a moment and not yet processed: earliest start first, then earliest creation. */
export async function roundsDue(ctx: QueryCtx, dueAt: number) {
  const rounds = await ctx.db
    .query('rounds')
    .withIndex('by_processedAt_dueAt', (q) => q.eq('processedAt', undefined).eq('dueAt', dueAt))
    .collect()
  const due = []
  for (const round of rounds) due.push({ round, group: (await ctx.db.get('groups', round.groupId))! })
  return due.sort(
    (a, b) =>
      a.group.startedAt! - b.group.startedAt! ||
      a.group.createdAt - b.group.createdAt ||
      a.group._creationTime - b.group._creationTime,
  )
}

/** The current round is the lowest-numbered round not yet processed. */
export async function currentRound(ctx: QueryCtx, groupId: Id<'groups'>) {
  return await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
    .filter((q) => q.eq(q.field('processedAt'), undefined))
    .first()
}

/**
 * Makes a round the current one: every member's contribution opens as Unpaid,
 * and the reminder and SR6 (Announcement Room) opening are set.
 */
export async function openRound(ctx: MutationCtx, roundId: Id<'rounds'>, userIds: Id<'users'>[]) {
  const { groupId, dueAt } = (await ctx.db.get('rounds', roundId))!
  for (const userId of userIds) {
    await ctx.db.insert('contributions', { roundId, groupId, userId, status: 'unpaid', coveredByDeposit: false })
  }
  await ctx.db.patch('rounds', roundId, { remindAt: reminderAt(dueAt), roomOpensAt: roomOpensAt(dueAt) })
}

/**
 * Refuses a contribution the user can't pay at this moment: not theirs, not
 * Unpaid, or at or after the round's payout deadline.
 */
export async function checkCanPay(
  ctx: QueryCtx,
  contributionId: Id<'contributions'>,
  userId: Id<'users'>,
  now: number,
): Promise<{ contribution: Doc<'contributions'>; group: Doc<'groups'> }> {
  const contribution = await ctx.db.get('contributions', contributionId)
  if (contribution === null || contribution.userId !== userId) throw new ConvexError({ code: 'CONTRIBUTION_NOT_FOUND' })
  if (contribution.status === 'paid') throw new ConvexError({ code: 'CONTRIBUTION_PAID' })
  if (contribution.status !== 'unpaid' || (await isPastDeadline(ctx, contribution, now))) {
    throw new ConvexError({ code: 'DEADLINE_PASSED' })
  }
  return { contribution, group: (await ctx.db.get('groups', contribution.groupId))! }
}

/** True from the exact moment of the round's payout deadline. */
async function isPastDeadline(ctx: QueryCtx, { roundId }: Doc<'contributions'>, now: number) {
  return now >= (await ctx.db.get('rounds', roundId))!.dueAt
}

/**
 * Moves the contribution into the group balance and sets the member to Paid
 * for the round. The caller has already checked it can be paid.
 */
export async function recordContribution(
  ctx: MutationCtx,
  contribution: Doc<'contributions'>,
  payment: ContributionPayment,
  at: number,
) {
  const { _id, groupId, roundId, userId } = contribution
  const group = (await ctx.db.get('groups', groupId))!
  await moveMoney(ctx, {
    kind: 'contribution',
    amountCents: group.contributionCents,
    at,
    from: { kind: payment.source, userId },
    to: { kind: 'group' },
    groupId,
    roundId,
    cardPaymentId: payment.source === 'card' ? payment.cardPaymentId : undefined,
    ...(payment.autopay ? { autopay: true } : {}),
  })
  await ctx.db.patch('contributions', _id, {
    status: 'paid',
    paidAt: at,
    source: payment.source,
    ...(payment.autopay ? { autopay: true } : {}),
  })
}

/** The contribution's open card payment, if it has one. There's never more than one. */
export async function openCardPaymentOf(ctx: QueryCtx, contribution: Doc<'contributions'>) {
  const open = await ctx.db
    .query('cardPayments')
    .withIndex('by_user_status', (q) => q.eq('userId', contribution.userId).eq('status', 'open'))
    .collect()
  return open.find((p) => p.contributionId === contribution._id) ?? null
}

/** The 2-day reminder to every member still Unpaid. Clearing remindAt means it's sent once. */
export async function sendReminders(ctx: MutationCtx, roundId: Id<'rounds'>, at: number) {
  const { groupId, dueAt } = (await ctx.db.get('rounds', roundId))!
  const group = (await ctx.db.get('groups', groupId))!
  await ctx.db.patch('rounds', roundId, { remindAt: undefined })
  const contributions = await ctx.db
    .query('contributions')
    .withIndex('by_round', (q) => q.eq('roundId', roundId))
    .collect()
  for (const { userId, status } of contributions) {
    if (status !== 'unpaid') continue
    await notify(ctx, userId, 'contributionReminder', at, {
      group: group.name,
      groupId,
      amountCents: group.contributionCents,
      dueAt,
    })
  }
}
