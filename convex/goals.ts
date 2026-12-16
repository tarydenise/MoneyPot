import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import { mutation, query } from './_generated/server'
import { requireUser } from './lib/currentUser'
import { goalFields, goalOf, goalsOpen, goalValue, receivedPot } from './lib/goals'
import { getInvite, getMembership } from './lib/groups'

// SR5 (Member Goals and Goal Card). Only members of a group see its goals:
// groups.page shows them, and invites.review never does.

/**
 * Saves the goal typed on the invite page, when Accept and pay is pressed. It
 * becomes the member's goal once the security deposit is paid, by wallet or card.
 */
export const setOnInvite = mutation({
  args: { groupId: v.id('groups'), goal: goalValue },
  returns: v.null(),
  handler: async (ctx, { groupId, goal }) => {
    const user = await requireUser(ctx)
    const invite = await getInvite(ctx, groupId, user._id)
    if (invite === null) throw new ConvexError({ code: 'INVITE_GONE' })
    await ctx.db.patch('pendingInvites', invite._id, goalFields(goal))
    return null
  },
})

/**
 * Sets, changes or removes (null or a blank title) the caller's own goal,
 * while the group is Joining or Active.
 */
export const set = mutation({
  args: { groupId: v.id('groups'), goal: goalValue },
  returns: v.null(),
  handler: async (ctx, { groupId, goal }) => {
    const user = await requireUser(ctx)
    const group = await ctx.db.get('groups', groupId)
    const membership = await getMembership(ctx, groupId, user._id)
    if (group === null || membership === null) throw new ConvexError({ code: 'NOT_MEMBER' })
    if (!goalsOpen(group)) throw new ConvexError({ code: 'GOAL_LOCKED' })
    await ctx.db.patch('memberships', membership._id, goalFields(goal))
    return null
  },
})

/**
 * The caller's goal card: null until they've received the pot in this group,
 * and for anyone who isn't a member. canEdit is false once the group is
 * Completed; the card still downloads.
 */
export const card = query({
  args: { groupId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ groupId: v.id('groups'), groupName: v.string(), goal: goalValue, canEdit: v.boolean() }),
  ),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    const groupId = ctx.db.normalizeId('groups', args.groupId)
    if (userId === null || groupId === null) return null
    const group = await ctx.db.get('groups', groupId)
    const membership = await getMembership(ctx, groupId, userId)
    if (group === null || membership === null || !(await receivedPot(ctx, groupId, userId))) return null
    return { groupId, groupName: group.name, goal: goalOf(membership), canEdit: goalsOpen(group) }
  },
})
