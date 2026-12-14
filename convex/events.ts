import { v } from 'convex/values'
import { internalMutation } from './_generated/server'
import { getNow } from './lib/clock'
import { runEventsUpTo } from './lib/events'
import { closeStaleCardDeposits } from './lib/groups'
import { scheduleNextEvent } from './lib/schedule'

/** The scheduled job: runs everything due, then waits for the next event. */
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
 * missing, and closes card payments an earlier try couldn't.
 */
export const safetyCheck = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await runEventsUpTo(ctx, await getNow(ctx))
    await scheduleNextEvent(ctx)
    await closeStaleCardDeposits(ctx)
    return null
  },
})
