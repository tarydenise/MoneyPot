import { v } from 'convex/values'
import type { Id } from './_generated/dataModel'
import { internalQuery, type QueryCtx } from './_generated/server'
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
