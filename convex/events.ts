import { v } from 'convex/values'
import { internalMutation } from './_generated/server'
import { getNow } from './lib/clock'
import { runEventsUpTo } from './lib/events'
import { closeStaleCardPayments } from './lib/groups'
import { scheduleNextEvent } from './lib/schedule'

/**
 * The scheduled job: runs what's due, then waits for the next event. The card
 * check also calls it, to run the payout deadline it was checking.
 */
export const runJob = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await runEventsUpTo(ctx, await getNow(ctx))
    await scheduleNextEvent(ctx)
    return null
  },
})

/**
 * Every minute (crons.ts): runs anything overdue, puts the job back if it's
 * missing, starts a failed card check again, and closes card payments an
 * earlier try couldn't.
 */
export const safetyCheck = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await runEventsUpTo(ctx, await getNow(ctx))
    await scheduleNextEvent(ctx)
    await closeStaleCardPayments(ctx)
    return null
  },
})
