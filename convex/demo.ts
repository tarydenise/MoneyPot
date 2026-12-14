import { ConvexError, v } from 'convex/values'
import type { Id } from './_generated/dataModel'
import { internalQuery, mutation, type QueryCtx } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { runEventsUpTo } from './lib/events'
import { scheduleNextEvent } from './lib/schedule'
import { SEED_ACCOUNTS } from './lib/seedAccounts'

const seedAccount = v.union(
  v.object({
    userId: v.id('users'),
    email: v.string(),
    name: v.string(),
    stripeCustomerId: v.optional(v.string()),
  }),
  v.null(),
)

async function findPasswordUser(ctx: QueryCtx, key: 'ava' | 'ben') {
  const { email, name } = SEED_ACCOUNTS[key]
  const account = await ctx.db
    .query('authAccounts')
    .withIndex('providerAndAccountId', (q) => q.eq('provider', 'password').eq('providerAccountId', email))
    .first()
  if (account === null) return null
  const user = await ctx.db.get('users', account.userId)
  if (user === null) return null
  return { userId: user._id, email, name, stripeCustomerId: user.stripeCustomerId }
}

/** Ava's and Ben's login accounts, found by their seeded emails. */
export const getSeedAccounts = internalQuery({
  args: {},
  returns: v.object({ ava: seedAccount, ben: seedAccount }),
  handler: async (ctx) => ({
    ava: await findPasswordUser(ctx, 'ava'),
    ben: await findPasswordUser(ctx, 'ben'),
  }),
})

/** True only for the seeded admin (Ava). */
export const isAdmin = internalQuery({
  args: { userId: v.id('users') },
  returns: v.boolean(),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get('users', userId as Id<'users'>)
    return user?.isAdmin === true
  },
})

// The last time a Date can hold.
const MAX_TIME = 8.64e15

/**
 * Advance Time, from Ava's Demo menu: moves MoneyPot's clock forward to a time
 * (to the second) and runs every event it skips, in date order. When it skips
 * more than one payout deadline, the scheduled job carries on right away.
 */
export const advanceTime = mutation({
  args: { to: v.number() },
  returns: v.null(),
  handler: async (ctx, { to }) => {
    const user = await requireUser(ctx)
    if (user.isAdmin !== true) throw new ConvexError({ code: 'NOT_ADMIN' })
    if (!(to > (await getNow(ctx)) && to <= MAX_TIME && to % 1_000 === 0)) throw new ConvexError({ code: 'TIME_INVALID' })
    const clock = await ctx.db.query('appClock').unique()
    await ctx.db.patch('appClock', clock!._id, { offsetMs: to - Date.now() })
    await runEventsUpTo(ctx, to)
    await scheduleNextEvent(ctx)
    return null
  },
})
