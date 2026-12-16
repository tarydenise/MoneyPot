import { ConvexError } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { closeAtStripe } from './cardPayments'
import { getClockSettings } from './clock'
import { isFrozen, owedCents } from './debts'
import type { Goal } from './goalRules'
import { goalOf } from './goals'
import { CANCEL_AFTER_DAYS, GROUP_LIMIT, groupDetailsProblem, type GroupDetails } from './groupRules'
import { makeInviteCode } from './inviteCode'
import { moveMoney } from './money'
import { notify } from './notify'
import { openRound } from './rounds'
import { scheduleNextEvent } from './schedule'
import { DAY_MS, payoutDueAt } from './time'

// The group rules shared by wallet and card payments, so both follow the
// same path once the security deposit is paid.

/** How a security deposit was paid. */
export type DepositPayment = { source: 'wallet' } | { source: 'card'; cardPaymentId: Id<'cardPayments'> }

export async function getMembership(ctx: QueryCtx, groupId: Id<'groups'>, userId: Id<'users'>) {
  return await ctx.db
    .query('memberships')
    .withIndex('by_group_user', (q) => q.eq('groupId', groupId).eq('userId', userId))
    .unique()
}

export async function getMemberships(ctx: QueryCtx, groupId: Id<'groups'>) {
  return await ctx.db
    .query('memberships')
    .withIndex('by_group', (q) => q.eq('groupId', groupId))
    .collect()
}

/** Groups that count toward the 5-group limit. Pending invites don't. */
export const countsTowardLimit = (group: Doc<'groups'>) => group.status === 'joining' || group.status === 'active'

export async function isAtGroupLimit(ctx: QueryCtx, userId: Id<'users'>): Promise<boolean> {
  const memberships = await ctx.db
    .query('memberships')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect()
  let open = 0
  for (const { groupId } of memberships) {
    const group = await ctx.db.get('groups', groupId)
    if (group !== null && countsTowardLimit(group)) open++
  }
  return open >= GROUP_LIMIT
}

/** Refuses bad details, or a user who can't create a group. */
export async function checkCanCreate(ctx: QueryCtx, userId: Id<'users'>, details: GroupDetails) {
  const code = groupDetailsProblem(details)
  if (code !== null) throw new ConvexError({ code })
  if (await isFrozen(ctx, userId)) throw new ConvexError({ code: 'ACCOUNT_FROZEN' })
  if (await isAtGroupLimit(ctx, userId)) throw new ConvexError({ code: 'GROUP_LIMIT' })
}

/**
 * Makes a Joining group with its organizer as the first member and their
 * security deposit paid. The caller has already run checkCanCreate.
 */
export async function createGroup(
  ctx: MutationCtx,
  organizerId: Id<'users'>,
  details: GroupDetails,
  payment: DepositPayment,
  at: number,
): Promise<Id<'groups'>> {
  const groupId = await ctx.db.insert('groups', {
    ...details,
    name: details.name.trim(),
    organizerId,
    status: 'joining',
    inviteCode: await makeInviteCode(ctx),
    createdAt: at,
    cancelsAt: at + CANCEL_AFTER_DAYS * DAY_MS,
    balanceCents: 0,
  })
  await addMember(ctx, groupId, organizerId, payment, at)
  await scheduleNextEvent(ctx)
  return groupId
}

export async function getInvite(ctx: QueryCtx, groupId: Id<'groups'>, userId: Id<'users'>) {
  return await ctx.db
    .query('pendingInvites')
    .withIndex('by_user_group', (q) => q.eq('userId', userId).eq('groupId', groupId))
    .unique()
}

/**
 * Why a user can't join a group right now, as an error code, or null. They
 * need a pending invite: they entered the code and haven't declined.
 */
export async function joinProblem(ctx: QueryCtx, groupId: Id<'groups'>, userId: Id<'users'>) {
  const group = await ctx.db.get('groups', groupId)
  if (group === null || group.status !== 'joining') return 'GROUP_NOT_JOINING'
  if ((await getMembership(ctx, groupId, userId)) !== null) return 'ALREADY_MEMBER'
  if ((await getInvite(ctx, groupId, userId)) === null) return 'INVITE_GONE'
  if (await isFrozen(ctx, userId)) return 'ACCOUNT_FROZEN'
  if (await isAtGroupLimit(ctx, userId)) return 'GROUP_LIMIT'
  return null
}

/**
 * Adds a member who accepted an invite, and starts the group when it reaches
 * its member count. The caller has already checked joinProblem.
 */
export async function joinGroup(
  ctx: MutationCtx,
  groupId: Id<'groups'>,
  user: Doc<'users'>,
  payment: DepositPayment,
  at: number,
) {
  // SR5: the goal typed on the invite page goes with the new membership.
  const invite = await getInvite(ctx, groupId, user._id)
  await addMember(ctx, groupId, user._id, payment, at, invite && goalOf(invite))
  if (invite !== null) await ctx.db.delete('pendingInvites', invite._id)
  // For example a card form still open in another tab.
  await closeCardDeposits(ctx, groupId, user._id)

  const group = (await ctx.db.get('groups', groupId))!
  await notify(ctx, group.organizerId, 'memberJoined', at, { name: user.name ?? '', group: group.name, groupId })
  const members = await getMemberships(ctx, groupId)
  if (members.length >= group.memberCount) await startGroup(ctx, groupId, at)
}

/**
 * Sets a Joining group to Active with the members it has: the member count,
 * and so the full pot and the rounds, become the actual ones. Every payout
 * day is fixed now, and round 1's contributions open as Unpaid.
 */
export async function startGroup(ctx: MutationCtx, groupId: Id<'groups'>, at: number) {
  const group = (await ctx.db.get('groups', groupId))!
  const members = await getMemberships(ctx, groupId)
  await ctx.db.patch('groups', groupId, { status: 'active', startedAt: at, memberCount: members.length })
  await ctx.db.insert('groupHistory', { groupId, kind: 'start', at })

  const { deadlineMinuteOfDay } = await getClockSettings(ctx)
  for (let number = 1; number <= members.length; number++) {
    const dueAt = payoutDueAt(at, group.frequency, number, deadlineMinuteOfDay)
    const roundId = await ctx.db.insert('rounds', { groupId, number, dueAt })
    if (number === 1) await openRound(ctx, roundId, members.map((m) => m.userId))
  }
  await endJoining(ctx, groupId)
  await scheduleNextEvent(ctx)
}

/**
 * Cancels a Joining group, for Cancel group and automatic cancellation:
 * refunds every security deposit to its member's wallet and tells every
 * member. The caller reschedules the job.
 */
export async function cancelGroup(ctx: MutationCtx, groupId: Id<'groups'>, at: number) {
  const group = (await ctx.db.get('groups', groupId))!
  await ctx.db.patch('groups', groupId, { status: 'cancelled', endedAt: at })
  const deposits = await ctx.db
    .query('securityDeposits')
    .withIndex('by_group', (q) => q.eq('groupId', groupId))
    .collect()
  for (const { _id, userId, amountCents } of deposits) {
    await moveMoney(ctx, {
      kind: 'refund',
      amountCents,
      at,
      from: { kind: 'securityDeposit', userId },
      to: { kind: 'wallet', userId },
      groupId,
    })
    await ctx.db.patch('securityDeposits', _id, { state: 'refunded' })
    await notify(ctx, userId, 'groupCancelled', at, { group: group.name, groupId })
  }
  await ctx.db.insert('groupHistory', { groupId, kind: 'cancel', at })
  await endJoining(ctx, groupId)
}

// Once a group isn't Joining, its pending invites and open card security
// deposits end too.
async function endJoining(ctx: MutationCtx, groupId: Id<'groups'>) {
  const invites = await ctx.db
    .query('pendingInvites')
    .withIndex('by_group', (q) => q.eq('groupId', groupId))
    .collect()
  for (const invite of invites) await ctx.db.delete('pendingInvites', invite._id)
  await closeCardDeposits(ctx, groupId)
}

/**
 * Cancels open card security deposits at Stripe, for a whole group or one
 * user. One that already succeeded goes to the user's wallet.
 */
export async function closeCardDeposits(ctx: MutationCtx, groupId: Id<'groups'>, userId?: Id<'users'>) {
  const open = await ctx.db
    .query('cardPayments')
    .withIndex('by_group_status', (q) => q.eq('groupId', groupId).eq('status', 'open'))
    .collect()
  await closeAtStripe(
    ctx,
    open.filter((p) => p.purpose === 'securityDeposit' && (userId === undefined || p.userId === userId)),
  )
}

/**
 * Tries again to close card payments that are no longer any use, in case
 * closing one failed earlier (for example, Stripe was down): security deposits
 * whose user can't join any more, and repayments of a debt that has changed.
 */
export async function closeStaleCardPayments(ctx: MutationCtx) {
  const open = await ctx.db
    .query('cardPayments')
    .withIndex('by_status', (q) => q.eq('status', 'open'))
    .collect()
  const stale = []
  for (const payment of open) {
    if (payment.purpose === 'debtRepayment') {
      const debt = (await ctx.db.get('debts', payment.debtId!))!
      if ((await owedCents(ctx, debt)) !== payment.amountCents) stale.push(payment)
    }
    if (payment.purpose !== 'securityDeposit' || payment.groupId === undefined) continue
    const problem = await joinProblem(ctx, payment.groupId, payment.userId)
    // At the limit, they can still join once another group ends.
    if (problem !== null && problem !== 'GROUP_LIMIT') stale.push(payment)
  }
  await closeAtStripe(ctx, stale)
}

/** Takes the security deposit and adds the member, with the join in group history. */
export async function addMember(
  ctx: MutationCtx,
  groupId: Id<'groups'>,
  userId: Id<'users'>,
  payment: DepositPayment,
  at: number,
  goal: Goal | null = null,
) {
  const group = (await ctx.db.get('groups', groupId))!
  const amountCents = group.contributionCents
  await moveMoney(ctx, {
    kind: 'securityDeposit',
    amountCents,
    at,
    from: { kind: payment.source, userId },
    to: { kind: 'securityDeposit', userId },
    groupId,
    cardPaymentId: payment.source === 'card' ? payment.cardPaymentId : undefined,
  })
  await ctx.db.insert('securityDeposits', {
    groupId,
    userId,
    amountCents,
    state: 'unused',
    source: payment.source,
    paidAt: at,
  })
  await ctx.db.insert('memberships', {
    groupId,
    userId,
    joinedAt: at,
    autopayOn: false,
    ...(goal !== null && { goalTitle: goal.title, goalIcon: goal.icon }),
  })
  await ctx.db.insert('groupHistory', { groupId, kind: 'join', at, userId })
}
