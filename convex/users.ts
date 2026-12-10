import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { query } from './_generated/server'
import { getClockSettings } from './lib/clock'
import { groupStatus } from './schema'

/** The logged-in user's basic page: name, wallet, groups and the demo clock. */
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      isAdmin: v.boolean(),
      walletCents: v.number(),
      groups: v.array(v.object({ id: v.id('groups'), name: v.string(), status: groupStatus })),
      clock: v.object({
        offsetMs: v.number(),
        deadlineMinuteOfDay: v.number(),
        tAt: v.optional(v.number()),
      }),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return null
    const user = await ctx.db.get('users', userId)
    if (user === null) return null
    const wallet = await ctx.db
      .query('wallets')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first()
    const memberships = await ctx.db
      .query('memberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    const groups = []
    for (const membership of memberships) {
      const group = await ctx.db.get('groups', membership.groupId)
      if (group !== null) groups.push({ id: group._id, name: group.name, status: group.status })
    }
    const clock = await getClockSettings(ctx)
    return {
      name: user.name ?? '',
      isAdmin: user.isAdmin === true,
      walletCents: wallet?.balanceCents ?? 0,
      groups,
      clock: {
        offsetMs: clock.offsetMs,
        deadlineMinuteOfDay: clock.deadlineMinuteOfDay,
        tAt: clock.tAt,
      },
    }
  },
})
