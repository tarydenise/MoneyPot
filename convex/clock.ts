import { v } from 'convex/values'
import { mutation } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'

/**
 * MoneyPot's "now", so a countdown on screen runs from the server's time and
 * not the device's. A mutation, because a query's answer can be a cached one.
 */
export const now = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    await requireUser(ctx)
    return await getNow(ctx)
  },
})
