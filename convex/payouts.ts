import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { internalQuery, query } from './_generated/server'
import { openCardContributions } from './lib/payout'

/** The Stripe IDs the payout deadline's card check has to settle. */
export const openCardPayments = internalQuery({
  args: { dueAt: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { dueAt }) => (await openCardContributions(ctx, dueAt)).map((p) => p.stripePaymentIntentId),
})

/**
 * The latest announcement in each of the caller's groups, oldest first, for
 * the spotlight on every screen: the recipient's name, with no amount.
 */
export const latest = query({
  args: {},
  returns: v.array(
    v.object({
      roundId: v.id('rounds'),
      groupId: v.id('groups'),
      groupName: v.string(),
      round: v.number(),
      name: v.string(),
      at: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return []
    const memberships = await ctx.db
      .query('memberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    const announcements = []
    for (const { groupId } of memberships) {
      const event = await ctx.db
        .query('groupHistory')
        .withIndex('by_group', (q) => q.eq('groupId', groupId))
        .order('desc')
        .filter((q) => q.eq(q.field('kind'), 'announcement'))
        .first()
      if (event === null) continue
      const group = (await ctx.db.get('groups', groupId))!
      const round = (await ctx.db.get('rounds', event.roundId!))!
      const recipient = await ctx.db.get('users', event.userId!)
      announcements.push({
        roundId: round._id,
        groupId,
        groupName: group.name,
        round: round.number,
        name: recipient?.name ?? '',
        at: event.at,
      })
    }
    return announcements.sort((a, b) => a.at - b.at)
  },
})
