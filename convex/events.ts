import { v } from 'convex/values'
import { internalMutation } from './_generated/server'
import { getNow } from './lib/clock'
import { runEventsUpTo } from './lib/events'
import { closeStaleCardPayments } from './lib/groups'
import { scheduleNextEvent } from './lib/schedule'
import { retryPendingWithdrawals } from './lib/withdrawals'

/**
 * The scheduled job: runs what's due, then waits for the next event. The card
 * check also calls it, with cardsCheckedFor, to run the payout deadline whose
 * card payments and card autopay it has just finished.
 */
export const runJob = internalMutation({
  args: { cardsCheckedFor: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cardsCheckedFor }) => {
    await runEventsUpTo(ctx, await getNow(ctx), cardsCheckedFor)
    await scheduleNextEvent(ctx)
    return null
  },
})

/**
 * Every minute (crons.ts): runs anything overdue, puts the job back if it's
 * missing, starts a failed card check again, closes card payments an earlier
 * try couldn't, and sends again each withdrawal still waiting for Stripe.
 */
export const safetyCheck = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await runEventsUpTo(ctx, await getNow(ctx))
    await scheduleNextEvent(ctx)
    await closeStaleCardPayments(ctx)
    await retryPendingWithdrawals(ctx)
    return null
  },
})
