import { ConvexError, v } from 'convex/values'
import type { Doc } from './_generated/dataModel'
import { mutation, type MutationCtx } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { getMembership, getMemberships } from './lib/groups'
import { eligibleIds, openRequestOf, REASON_MAX } from './lib/payoutRequests'
import { currentRound } from './lib/rounds'
import { requestCutoffAt } from './lib/time'

// SR2 (Payout Requests). A Frozen member can request, vote and cancel like
// anyone else. Screens read requests through groups.page.

/**
 * Requests the current round's payout, with a written reason. Only a member
 * who hasn't received the pot, before the cutoff (one day before the payout
 * day), while the round has no Open request and at least 2 members haven't
 * received the pot.
 */
export const create = mutation({
  args: { groupId: v.id('groups'), reason: v.string() },
  returns: v.id('payoutRequests'),
  handler: async (ctx, { groupId, reason }) => {
    const user = await requireUser(ctx)
    const group = await ctx.db.get('groups', groupId)
    if (group === null || (await getMembership(ctx, groupId, user._id)) === null) {
      throw new ConvexError({ code: 'NOT_MEMBER' })
    }
    const round = group.status === 'active' ? await currentRound(ctx, groupId) : null
    if (round === null) throw new ConvexError({ code: 'REQUEST_GROUP_NOT_ACTIVE' })
    const now = await getNow(ctx)
    if (now >= requestCutoffAt(round.dueAt)) throw new ConvexError({ code: 'REQUESTS_CLOSED' })
    const memberIds = (await getMemberships(ctx, groupId)).map((m) => m.userId)
    const eligible = await eligibleIds(ctx, groupId, memberIds)
    if (!eligible.includes(user._id)) throw new ConvexError({ code: 'ALREADY_RECEIVED' })
    if (eligible.length < 2) throw new ConvexError({ code: 'REQUESTS_UNAVAILABLE' })
    if ((await openRequestOf(ctx, round._id)) !== null) throw new ConvexError({ code: 'REQUEST_OPEN' })
    const trimmed = reason.trim()
    if (trimmed.length === 0 || trimmed.length > REASON_MAX) throw new ConvexError({ code: 'REASON_INVALID' })

    return await ctx.db.insert('payoutRequests', {
      groupId,
      roundId: round._id,
      requesterId: user._id,
      reason: trimmed,
      state: 'open',
      createdAt: now,
    })
  },
})

// An Open request whose voting hasn't closed: before its round's payout deadline.
async function requireOpen(ctx: MutationCtx, request: Doc<'payoutRequests'>, now: number) {
  const round = (await ctx.db.get('rounds', request.roundId))!
  if (request.state !== 'open' || now >= round.dueAt) throw new ConvexError({ code: 'VOTING_CLOSED' })
}

/** Votes yes or no, or changes the vote, until the payout deadline. The requester can't vote. */
export const vote = mutation({
  args: { requestId: v.id('payoutRequests'), vote: v.union(v.literal('yes'), v.literal('no')) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    const request = await ctx.db.get('payoutRequests', args.requestId)
    if (request === null || (await getMembership(ctx, request.groupId, user._id)) === null) {
      throw new ConvexError({ code: 'NOT_MEMBER' })
    }
    if (request.requesterId === user._id) throw new ConvexError({ code: 'REQUESTER_CANNOT_VOTE' })
    const now = await getNow(ctx)
    await requireOpen(ctx, request, now)

    const mine = await ctx.db
      .query('votes')
      .withIndex('by_request_voter', (q) => q.eq('requestId', request._id).eq('voterId', user._id))
      .unique()
    if (mine === null) {
      await ctx.db.insert('votes', { requestId: request._id, voterId: user._id, vote: args.vote, at: now })
    } else {
      await ctx.db.patch('votes', mine._id, { vote: args.vote, at: now })
    }
    return null
  },
})

/** The requester cancels their request while it's Open. */
export const cancel = mutation({
  args: { requestId: v.id('payoutRequests') },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const user = await requireUser(ctx)
    const request = await ctx.db.get('payoutRequests', requestId)
    if (request === null || request.requesterId !== user._id) throw new ConvexError({ code: 'NOT_REQUESTER' })
    const now = await getNow(ctx)
    await requireOpen(ctx, request, now)
    await ctx.db.patch('payoutRequests', requestId, { state: 'cancelled', closedAt: now })
    return null
  },
})
