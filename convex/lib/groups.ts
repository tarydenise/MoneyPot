import { ConvexError } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { CANCEL_AFTER_DAYS, GROUP_LIMIT, groupDetailsProblem, type GroupDetails } from './groupRules'
import { makeInviteCode } from './inviteCode'
import { moveMoney } from './money'
import { DAY_MS } from './time'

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
  return groupId
}

/** Takes the security deposit and adds the member, with the join in group history. */
export async function addMember(
  ctx: MutationCtx,
  groupId: Id<'groups'>,
  userId: Id<'users'>,
  payment: DepositPayment,
  at: number,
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
  await ctx.db.insert('memberships', { groupId, userId, joinedAt: at, autopayOn: false })
  await ctx.db.insert('groupHistory', { groupId, kind: 'join', at, userId })
}
