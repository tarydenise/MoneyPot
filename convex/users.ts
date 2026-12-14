import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { query } from './_generated/server'
import { getClockSettings } from './lib/clock'

/** The logged-in user's name, wallet and the demo clock. */
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      isAdmin: v.boolean(),
      walletCents: v.number(),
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
    const clock = await getClockSettings(ctx)
    return {
      name: user.name ?? '',
      isAdmin: user.isAdmin === true,
      walletCents: wallet?.balanceCents ?? 0,
      clock: {
        offsetMs: clock.offsetMs,
        deadlineMinuteOfDay: clock.deadlineMinuteOfDay,
        tAt: clock.tAt,
      },
    }
  },
})
