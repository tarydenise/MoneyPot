import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'

// SR2 (Payout Requests): the rules shared by the mutations, the group page and
// the payout deadline.

export const REASON_MAX = 200

/** The group's members who haven't received the pot yet. */
export async function eligibleIds(ctx: QueryCtx, groupId: Id<'groups'>, memberIds: Id<'users'>[]) {
  const rounds = await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
    .collect()
  const received = new Set(rounds.map((r) => r.recipientId))
  return memberIds.filter((id) => !received.has(id))
}

/** The round's Open request. There's never more than one. */
export async function openRequestOf(ctx: QueryCtx, roundId: Id<'rounds'>) {
  const requests = await ctx.db
    .query('payoutRequests')
    .withIndex('by_round', (q) => q.eq('roundId', roundId))
    .collect()
  return requests.find((r) => r.state === 'open') ?? null
}

/** The vote totals. Screens get these, never who voted. */
export async function voteTotals(ctx: QueryCtx, requestId: Id<'payoutRequests'>) {
  const votes = await ctx.db
    .query('votes')
    .withIndex('by_request', (q) => q.eq('requestId', requestId))
    .collect()
  const yes = votes.filter((v) => v.vote === 'yes').length
  return { yes, no: votes.length - yes }
}

/** Approved when "yes" votes outnumber or tie "no" votes, so 0–0 is approved. */
export const isApproved = ({ yes, no }: { yes: number; no: number }) => yes >= no

/**
 * Payout deadline, pass 1 step 3: voting closes. The round's Open request
 * becomes Approved or Not approved. Returns the approved requester, or null.
 */
export async function closeVoting(ctx: MutationCtx, round: Doc<'rounds'>): Promise<Id<'users'> | null> {
  const request = await openRequestOf(ctx, round._id)
  if (request === null) return null
  const approved = isApproved(await voteTotals(ctx, request._id))
  await ctx.db.patch('payoutRequests', request._id, {
    state: approved ? 'approved' : 'notApproved',
    closedAt: round.dueAt,
  })
  return approved ? request.requesterId : null
}
