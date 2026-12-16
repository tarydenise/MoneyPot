'use node'

import { v } from 'convex/values'
import { internal } from './_generated/api'
import { internalAction } from './_generated/server'
import { isRefusal, sendTransfer, stripeClient } from './lib/stripe'

/**
 * Sends a Pending withdrawal to the shared connected account. Complete on
 * success; Refused when Stripe clearly says no. With no clear answer, it stays
 * Pending and the safety check tries again (lib/withdrawals.ts).
 */
export const send = internalAction({
  args: { transferId: v.id('transfers') },
  returns: v.null(),
  handler: async (ctx, { transferId }): Promise<null> => {
    const withdrawal = await ctx.runQuery(internal.withdrawals.toSend, { transferId })
    if (withdrawal === null) return null
    let stripeTransferId: string
    try {
      stripeTransferId = await sendTransfer(stripeClient(), { transferId, ...withdrawal })
    } catch (error) {
      if (isRefusal(error)) {
        console.error(`Stripe refused withdrawal ${transferId}.`, error)
        await ctx.runMutation(internal.withdrawals.markRefused, { transferId })
      } else {
        console.error(`Withdrawal ${transferId} got no clear answer from Stripe. It stays Pending.`, error)
      }
      return null
    }
    await ctx.runMutation(internal.withdrawals.markComplete, { transferId, stripeTransferId })
    return null
  },
})
