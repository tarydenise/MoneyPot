import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { repayFromPot } from './debts'
import { getMemberships } from './groups'
import { moveMoney } from './money'
import { notify } from './notify'
import { openRound } from './rounds'

// The payout deadline (build spec section 5). One payout deadline is every
// round due at the same moment. Its card payments have been checked at Stripe
// before this runs.

type Due = { group: Doc<'groups'>; round: Doc<'rounds'>; memberIds: Id<'users'>[] }

/** The rounds due at a moment and not yet processed: earliest start first, then earliest creation. */
async function roundsDue(ctx: QueryCtx, dueAt: number) {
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

/** Open card payments for the contributions due at a moment, including any whose webhook came too late. */
export async function openCardContributions(ctx: QueryCtx, dueAt: number) {
  const payments = []
  for (const { group } of await roundsDue(ctx, dueAt)) {
    const open = await ctx.db
      .query('cardPayments')
      .withIndex('by_group_status', (q) => q.eq('groupId', group._id).eq('status', 'open'))
      .collect()
    payments.push(...open.filter((p) => p.purpose === 'contribution'))
  }
  return payments
}

/**
 * Runs a payout deadline for every group due, in one all-or-nothing step:
 * pass 1 for each group, then pass 2 for each group. A debt recorded in pass 1
 * can so be repaid by any pot in pass 2. Each round is marked processed here,
 * so it can't run twice.
 */
export async function runPayoutDeadline(ctx: MutationCtx, dueAt: number) {
  const settled = []
  for (const { group, round } of await roundsDue(ctx, dueAt)) {
    const memberIds = (await getMemberships(ctx, group._id)).map((m) => m.userId)
    const due = { group, round, memberIds }
    settled.push({ due, recipientId: await settleContributions(ctx, due) })
  }
  for (const { due, recipientId } of settled) await payOut(ctx, due, recipientId)
}

/** Pass 1 (steps 1–6). Returns the recipient. */
async function settleContributions(ctx: MutationCtx, { group, round, memberIds }: Due): Promise<Id<'users'>> {
  // 1. SR1 (Autopay): wallet autopay pays Unpaid contributions here.

  // 2. Unpaid becomes Missed.
  const contributions = await ctx.db
    .query('contributions')
    .withIndex('by_round', (q) => q.eq('roundId', round._id))
    .collect()
  const missed = contributions.filter((c) => c.status === 'unpaid')
  for (const { _id } of missed) await ctx.db.patch('contributions', _id, { status: 'missed' })

  // 3. SR2 (Payout Requests): voting closes here. An approved request's
  // requester becomes the recipient, with chosenBy 'request'.

  // 4. The recipient.
  const recipientId = await drawRecipient(ctx, group._id, memberIds)
  await ctx.db.patch('rounds', round._id, { processedAt: round.dueAt, recipientId, chosenBy: 'draw' })

  // 5 and 6. The recipient's own miss uses no security deposit and records no debt.
  for (const contribution of missed) {
    if (contribution.userId !== recipientId) await coverOrRecordDebt(ctx, group, round, contribution, recipientId)
  }
  return recipientId
}

/** A random draw from the members who haven't received the pot. Convex seeds Math.random on the server. */
async function drawRecipient(ctx: QueryCtx, groupId: Id<'groups'>, memberIds: Id<'users'>[]) {
  const rounds = await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
    .collect()
  const received = new Set(rounds.map((r) => r.recipientId))
  const eligible = memberIds.filter((id) => !received.has(id))
  if (eligible.length === 0) throw new Error(`Group ${groupId} has no member left to receive the pot`)
  return eligible[Math.floor(Math.random() * eligible.length)]
}

// Covers a Missed contribution with the member's Unused security deposit, or
// records it as a debt to the round's recipient.
async function coverOrRecordDebt(
  ctx: MutationCtx,
  group: Doc<'groups'>,
  round: Doc<'rounds'>,
  { _id: contributionId, userId }: Doc<'contributions'>,
  recipientId: Id<'users'>,
) {
  const deposit = await ctx.db
    .query('securityDeposits')
    .withIndex('by_group_user', (q) => q.eq('groupId', group._id).eq('userId', userId))
    .unique()
  if (deposit?.state !== 'unused') {
    await ctx.db.insert('debts', {
      debtorId: userId,
      creditorId: recipientId,
      groupId: group._id,
      roundId: round._id,
      contributionId,
      amountCents: group.contributionCents,
      recordedAt: round.dueAt,
    })
    return
  }
  await moveMoney(ctx, {
    kind: 'contributionFromDeposit',
    amountCents: deposit.amountCents,
    at: round.dueAt,
    from: { kind: 'securityDeposit', userId },
    to: { kind: 'group' },
    groupId: group._id,
    roundId: round._id,
  })
  await ctx.db.patch('securityDeposits', deposit._id, { state: 'used', usedForContributionId: contributionId })
  await ctx.db.patch('contributions', contributionId, { coveredByDeposit: true })
}

/** Pass 2 (steps 7–11). */
async function payOut(ctx: MutationCtx, { group, round, memberIds }: Due, recipientId: Id<'users'>) {
  const at = round.dueAt
  const groupId = group._id

  // 7. The pot is what the group holds for this round. It can be $0.
  const potCents = (await ctx.db.get('groups', groupId))!.balanceCents
  await ctx.db.patch('rounds', round._id, { potCents })

  // 8 and 9. The whole pot goes to the recipient, then repays their debts. No
  // more than the pot is ever taken from the wallet.
  if (potCents > 0) {
    await moveMoney(ctx, {
      kind: 'pot',
      amountCents: potCents,
      at,
      from: { kind: 'group' },
      to: { kind: 'wallet', userId: recipientId },
      groupId,
      roundId: round._id,
    })
    await repayFromPot(ctx, recipientId, potCents, round._id, at)
  }

  // 10. Announce the recipient, by name only. Screens show it through
  // payouts.latest and groups.page.
  await ctx.db.insert('groupHistory', { groupId, kind: 'announcement', at, userId: recipientId, roundId: round._id })
  const name = (await ctx.db.get('users', recipientId))?.name ?? ''
  for (const userId of memberIds) {
    await notify(ctx, userId, 'payoutAnnounced', at, { name, group: group.name, groupId, round: round.number })
  }

  // 11. The final round, or the next round opens.
  if (round.number === group.memberCount) {
    await completeGroup(ctx, groupId, at)
    return
  }
  const next = await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId).eq('number', round.number + 1))
    .unique()
  await openRound(ctx, next!._id, memberIds)
}

async function completeGroup(ctx: MutationCtx, groupId: Id<'groups'>, at: number) {
  const deposits = await ctx.db
    .query('securityDeposits')
    .withIndex('by_group', (q) => q.eq('groupId', groupId))
    .collect()
  for (const { _id, userId, amountCents, state } of deposits) {
    if (state !== 'unused') continue
    await moveMoney(ctx, {
      kind: 'returnedDeposit',
      amountCents,
      at,
      from: { kind: 'securityDeposit', userId },
      to: { kind: 'wallet', userId },
      groupId,
    })
    await ctx.db.patch('securityDeposits', _id, { state: 'returned' })
  }
  await ctx.db.patch('groups', groupId, { status: 'completed', endedAt: at })
}
