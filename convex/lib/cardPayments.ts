import { internal } from '../_generated/api'
import type { Doc } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'

/**
 * Cancels open card payments at Stripe, right after this mutation. One that
 * already succeeded is recorded instead.
 */
export async function closeAtStripe(ctx: MutationCtx, payments: Doc<'cardPayments'>[]) {
  if (payments.length === 0) return
  await ctx.scheduler.runAfter(0, internal.paymentsActions.closeOpenPayments, {
    stripePaymentIntentIds: payments.map((p) => p.stripePaymentIntentId),
  })
}
