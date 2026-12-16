import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { mutation, query } from './_generated/server'
import { getClockSettings } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { isFrozen } from './lib/debts'
import { language } from './schema'

/** The logged-in user's name, wallet, whether they're Frozen, and the demo clock. No one else sees these. */
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      isAdmin: v.boolean(),
      walletCents: v.number(),
      isFrozen: v.boolean(),
      tourPending: v.boolean(),
      language: v.optional(language),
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
      isFrozen: await isFrozen(ctx, userId),
      tourPending: user.tourPending === true,
      language: user.language,
      clock: {
        offsetMs: clock.offsetMs,
        deadlineMinuteOfDay: clock.deadlineMinuteOfDay,
        tAt: clock.tAt,
      },
    }
  },
})

/**
 * SR3 (Onboarding Tour): the dashboard calls this when it sees a pending tour.
 * It clears the flag and says whether it was still set, so the tour launches
 * once, even with two tabs open.
 */
export const claimTour = mutation({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const user = await requireUser(ctx)
    if (user.tourPending !== true) return false
    await ctx.db.patch('users', user._id, { tourPending: undefined })
    return true
  },
})

/** SR4 (Language Options): saves the language picked from the globe to the user. */
export const setLanguage = mutation({
  args: { language },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx)
    await ctx.db.patch('users', user._id, { language: args.language })
    return null
  },
})
