'use node'

import { ConvexError, v } from 'convex/values'
import type Stripe from 'stripe'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { action, internalAction, type ActionCtx } from './_generated/server'
import { closePayment, ensureCustomer, openPayment, savedCardOf, savedCardSession, stripeClient } from './lib/stripe'
import { groupDetails } from './schema'

// The Stripe side of card payments. Each step's database work is one
// mutation in payments.ts.

const openResult = v.object({
  cardPaymentId: v.id('cardPayments'),
  // Both missing when the payment had already succeeded: the pay screen then
  // only has to show how it was recorded.
  clientSecret: v.optional(v.string()),
  customerSessionClientSecret: v.optional(v.string()),
})
type OpenResult = {
  cardPaymentId: Id<'cardPayments'>
  clientSecret?: string
  customerSessionClientSecret?: string
}

type Payer = { userId: Id<'users'>; email: string; name: string; stripeCustomerId?: string }

async function customerFor(ctx: ActionCtx, stripe: Stripe, payer: Payer): Promise<string> {
  const customer = await ensureCustomer(stripe, payer)
  if (customer !== payer.stripeCustomerId) {
    await ctx.runMutation(internal.payments.saveCustomer, { userId: payer.userId, stripeCustomerId: customer })
  }
  return customer
}

async function recordSuccess(ctx: ActionCtx, stripe: Stripe, stripePaymentIntentId: string, eventId?: string) {
  await ctx.runMutation(internal.payments.recordSucceeded, {
    stripePaymentIntentId,
    eventId,
    savedCard: await savedCardOf(stripe, stripePaymentIntentId),
  })
}

// Runs the Stripe steps of opening a payment. A MoneyPot refusal passes
// through; a Stripe failure is logged and shown as PAYMENT_FAILED.
async function withStripe<T>(run: (stripe: Stripe) => Promise<T>): Promise<T> {
  try {
    return await run(stripeClient())
  } catch (error) {
    if (error instanceof ConvexError) throw error
    console.error('Opening a card payment failed.', error)
    throw new ConvexError({ code: 'PAYMENT_FAILED' })
  }
}

/**
 * Opens the security deposit payment for a new group. The group is created
 * only once the payment succeeds. A user has one such payment open at a time:
 * the same details reuse it, and changed details cancel it.
 */
export const openCreate = action({
  args: { details: groupDetails },
  returns: openResult,
  handler: async (ctx, { details }): Promise<OpenResult> => {
    const { payer, open } = await ctx.runQuery(internal.payments.prepareCreate, { details })
    return await withStripe(async (stripe) => {
      const customer = await customerFor(ctx, stripe, payer)
      let reused: OpenResult | undefined
      for (const old of open) {
        const payment = await stripe.paymentIntents.retrieve(old.stripePaymentIntentId)
        const draft = old.groupDraft!
        const same =
          draft.name === details.name &&
          draft.contributionCents === details.contributionCents &&
          draft.frequency === details.frequency &&
          draft.memberCount === details.memberCount
        if (same && reused === undefined && payment.status === 'requires_payment_method') {
          reused = { cardPaymentId: old.id, clientSecret: payment.client_secret! }
        } else if ((await closePayment(stripe, old.stripePaymentIntentId)) === 'succeeded') {
          // Already paid, and its webhook hasn't arrived yet.
          await recordSuccess(ctx, stripe, old.stripePaymentIntentId)
          if (same) return { cardPaymentId: old.id }
        } else {
          await ctx.runMutation(internal.payments.markCancelled, { stripePaymentIntentId: old.stripePaymentIntentId })
        }
      }
      if (reused === undefined) {
        const payment = await openPayment(stripe, customer, details.contributionCents, 'MoneyPot security deposit')
        const cardPaymentId = await ctx.runMutation(internal.payments.saveOpenCreate, {
          userId: payer.userId,
          stripePaymentIntentId: payment.id,
          details,
        })
        reused = { cardPaymentId, clientSecret: payment.client_secret! }
      }
      return { ...reused, customerSessionClientSecret: await savedCardSession(stripe, customer) }
    })
  },
})

/**
 * A webhook from Stripe, called by the HTTP action in http.ts. Returns false
 * when the signature is wrong. Any other failure throws, so Stripe sends the
 * event again.
 */
export const handleWebhook = internalAction({
  args: { body: v.string(), signature: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { body, signature }) => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET
    if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set on this Convex deployment')
    const stripe = stripeClient()
    let event: Stripe.Event
    try {
      event = await stripe.webhooks.constructEventAsync(body, signature, secret)
    } catch (error) {
      console.error('Rejected a webhook with a bad signature.', error)
      return false
    }
    if (event.type === 'payment_intent.succeeded') {
      await recordSuccess(ctx, stripe, event.data.object.id, event.id)
    }
    return true
  },
})
