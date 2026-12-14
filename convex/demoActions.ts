'use node'

import { createAccount, getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import { action, internalAction, type ActionCtx } from './_generated/server'
import { RESET_MINUTES_MAX, RESET_MINUTES_MIN, SEED_ACCOUNTS, SEED_PASSWORD } from './lib/seedAccounts'
import { prepareSeedStripe, type SeedStripeResult } from './lib/stripeSeed'

function checkMinutes(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < RESET_MINUTES_MIN || minutes > RESET_MINUTES_MAX) {
    throw new ConvexError({ code: 'MINUTES_INVALID' })
  }
}

// Stripe first (customers, one 0077 card each, the $250 charge), then the
// all-or-nothing reseed mutation.
async function runReset(ctx: ActionCtx, minutes: number): Promise<{ tAt: number }> {
  const { ava, ben } = await ctx.runQuery(internal.demo.getSeedAccounts, {})
  if (ava === null || ben === null) {
    throw new Error('Ava and Ben must exist before a reset. Run demoActions:seedFirstRun first.')
  }
  let stripe: SeedStripeResult
  try {
    stripe = await prepareSeedStripe({ ava, ben })
  } catch (error) {
    // Stops the reset before any MoneyPot data changes. The real error goes to
    // the Convex logs; the screen shows the translated STRIPE_FAILED message.
    console.error('Reset stopped: Stripe failed.', error)
    throw new ConvexError({ code: 'STRIPE_FAILED' })
  }
  return await ctx.runMutation(internal.seed.reseed, {
    minutes,
    ava: { userId: ava.userId, ...stripe.ava },
    ben: { userId: ben.userId, ...stripe.ben },
    seedChargeId: stripe.seedChargeId,
  })
}

/** Reset Demo, from Ava's Demo menu. */
export const resetDemo = action({
  args: { minutes: v.number() },
  returns: v.object({ tAt: v.number() }),
  handler: async (ctx, { minutes }) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) throw new ConvexError({ code: 'NOT_SIGNED_IN' })
    if (!(await ctx.runQuery(internal.demo.isAdmin, { userId }))) {
      throw new ConvexError({ code: 'NOT_ADMIN' })
    }
    checkMinutes(minutes)
    return await runReset(ctx, minutes)
  },
})

/**
 * The first seed on a deployment: creates Ava's and Ben's logins, then runs
 * the same reset (which adds Casey). Run once per deployment, from the CLI or
 * the Convex dashboard. Refuses once a seed has finished (Ava is the admin);
 * after that, use Reset Demo. If a first run stopped partway, it can be rerun.
 */
export const seedFirstRun = internalAction({
  args: { minutes: v.number() },
  returns: v.object({ tAt: v.number() }),
  handler: async (ctx, { minutes }) => {
    checkMinutes(minutes)
    const existing = await ctx.runQuery(internal.demo.getSeedAccounts, {})
    if (existing.ava !== null && (await ctx.runQuery(internal.demo.isAdmin, { userId: existing.ava.userId }))) {
      throw new ConvexError({ code: 'ALREADY_SEEDED' })
    }
    for (const key of ['ava', 'ben'] as const) {
      if (existing[key] !== null) continue
      const { email, name } = SEED_ACCOUNTS[key]
      await createAccount(ctx, {
        provider: 'password',
        account: { id: email, secret: SEED_PASSWORD },
        profile: { email, name },
      })
    }
    return await runReset(ctx, minutes)
  },
})
