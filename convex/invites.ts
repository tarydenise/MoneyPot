import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import { mutation, query } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { isFrozen } from './lib/debts'
import {
  closeCardDeposits,
  getInvite,
  getMembership,
  getMemberships,
  isAtGroupLimit,
  joinGroup,
  joinProblem,
} from './lib/groups'
import { notify } from './lib/notify'
import { frequency } from './schema'

/**
 * Enters an invite code. It works only while the group is Joining, and saves
 * a pending invite to accept or decline. Pending invites don't count toward
 * the 5-group limit, so the limit is checked on accepting. A Frozen user can't
 * join, so they can't enter one.
 */
export const enterCode = mutation({
  args: { code: v.string() },
  returns: v.object({ groupId: v.id('groups'), isMember: v.boolean() }),
  handler: async (ctx, { code }) => {
    const user = await requireUser(ctx)
    if (await isFrozen(ctx, user._id)) throw new ConvexError({ code: 'ACCOUNT_FROZEN' })
    const group = await ctx.db
      .query('groups')
      .withIndex('by_inviteCode', (q) => q.eq('inviteCode', code.trim().toUpperCase()))
      .unique()
    if (group === null || group.status !== 'joining') throw new ConvexError({ code: 'INVITE_CODE_INVALID' })
    const isMember = (await getMembership(ctx, group._id, user._id)) !== null
    if (!isMember && (await getInvite(ctx, group._id, user._id)) === null) {
      await ctx.db.insert('pendingInvites', { userId: user._id, groupId: group._id, enteredAt: await getNow(ctx) })
    }
    return { groupId: group._id, isMember }
  },
})

/** The dashboard's pending invites, newest first. */
export const listMine = query({
  args: {},
  returns: v.array(
    v.object({
      groupId: v.id('groups'),
      name: v.string(),
      organizerName: v.string(),
      contributionCents: v.number(),
      frequency,
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return []
    const invites = await ctx.db
      .query('pendingInvites')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .collect()
    const result = []
    for (const { groupId } of invites) {
      const group = await ctx.db.get('groups', groupId)
      if (group === null) continue
      const organizer = await ctx.db.get('users', group.organizerId)
      result.push({
        groupId,
        name: group.name,
        organizerName: organizer?.name ?? '',
        contributionCents: group.contributionCents,
        frequency: group.frequency,
      })
    }
    return result
  },
})

/** The group details to review before joining; null without a pending invite. */
export const review = query({
  args: { groupId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      groupId: v.id('groups'),
      name: v.string(),
      organizerName: v.string(),
      contributionCents: v.number(),
      frequency,
      memberCount: v.number(),
      joinedCount: v.number(),
      fullPotCents: v.number(),
      atGroupLimit: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    const groupId = ctx.db.normalizeId('groups', args.groupId)
    if (userId === null || groupId === null) return null
    const group = await ctx.db.get('groups', groupId)
    if (group === null || (await getInvite(ctx, groupId, userId)) === null) return null
    const organizer = await ctx.db.get('users', group.organizerId)
    return {
      groupId,
      name: group.name,
      organizerName: organizer?.name ?? '',
      contributionCents: group.contributionCents,
      frequency: group.frequency,
      memberCount: group.memberCount,
      joinedCount: (await getMemberships(ctx, groupId)).length,
      fullPotCents: group.contributionCents * group.memberCount,
      atGroupLimit: await isAtGroupLimit(ctx, userId),
    }
  },
})

/** Accept and pay, with the security deposit paid from the wallet. */
export const acceptWithWallet = mutation({
  args: { groupId: v.id('groups') },
  returns: v.null(),
  handler: async (ctx, { groupId }) => {
    const user = await requireUser(ctx)
    const code = await joinProblem(ctx, groupId, user._id)
    if (code !== null) throw new ConvexError({ code })
    await joinGroup(ctx, groupId, user, { source: 'wallet' }, await getNow(ctx))
    return null
  },
})

/** Declines an invite. The organizer is told, and group history isn't changed. */
export const decline = mutation({
  args: { groupId: v.id('groups') },
  returns: v.null(),
  handler: async (ctx, { groupId }) => {
    const user = await requireUser(ctx)
    const invite = await getInvite(ctx, groupId, user._id)
    if (invite === null) throw new ConvexError({ code: 'INVITE_GONE' })
    await ctx.db.delete('pendingInvites', invite._id)
    await closeCardDeposits(ctx, groupId, user._id)
    const group = (await ctx.db.get('groups', groupId))!
    await notify(ctx, group.organizerId, 'inviteDeclined', await getNow(ctx), {
      name: user.name ?? '',
      group: group.name,
      groupId,
    })
    return null
  },
})
