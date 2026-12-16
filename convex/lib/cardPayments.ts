import { internal } from '../_generated/api'
import type { Doc } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import { moveMoney } from './money'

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

// A card payment that came too late to be used goes to the payer's wallet: two
// entries, the card charge then the refund, in their own transaction history.
// They have no group or debt, so no group ledger shows them.
export async function cardToWallet(
  ctx: MutationCtx,
  { _id: cardPaymentId, userId, amountCents }: Doc<'cardPayments'>,
  kind: 'securityDeposit' | 'debtRepayment' | 'contribution',
  through: 'securityDeposit' | 'held',
  at: number,
) {
  await moveMoney(ctx, {
    kind,
    amountCents,
    at,
    from: { kind: 'card', userId },
    to: { kind: through, userId },
    cardPaymentId,
  })
  await moveMoney(ctx, {
    kind: 'refund',
    amountCents,
    at,
    from: { kind: through, userId },
    to: { kind: 'wallet', userId },
    cardPaymentId,
  })
  await ctx.db.patch('cardPayments', cardPaymentId, { outcome: 'toWallet' })
}
