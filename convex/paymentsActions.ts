'use node'

import { ConvexError, v } from 'convex/values'
import type Stripe from 'stripe'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { action, internalAction, type ActionCtx } from './_generated/server'
import {
  chargeSavedCard,
  closePayment,
  ensureCustomer,
  isRefusal,
  openPayment,
  paymentIntentOfError,
  savedCardOf,
  savedCardSession,
  stripeClient,
} from './lib/stripe'
import { groupDetails } from './schema'

const DEPOSIT_DESCRIPTION = 'MoneyPot security deposit'
const CONTRIBUTION_DESCRIPTION = 'MoneyPot contribution'
const DEBT_DESCRIPTION = 'MoneyPot debt repayment'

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

async function recordSuccess(
  ctx: ActionCtx,
  stripe: Stripe,
  stripePaymentIntentId: string,
  options: { eventId?: string; atDeadline?: boolean } = {},
) {
  await ctx.runMutation(internal.payments.recordSucceeded, {
    stripePaymentIntentId,
    ...options,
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

type OpenPayment = { id: Id<'cardPayments'>; stripePaymentIntentId: string }

// Opens a card payment, or reuses the one already open for the same thing. Any
// other in `open` is cancelled.
async function openCardPayment<P extends OpenPayment>(
  ctx: ActionCtx,
  stripe: Stripe,
  options: {
    payer: Payer
    amountCents: number
    description: string
    open: P[]
    isSame: (payment: P) => boolean
    save: (stripePaymentIntentId: string) => Promise<Id<'cardPayments'>>
  },
): Promise<OpenResult> {
  const customer = await customerFor(ctx, stripe, options.payer)
  let result: OpenResult | undefined
  for (const old of options.open) {
    const same = options.isSame(old)
    if (same && result === undefined) {
      const payment = await stripe.paymentIntents.retrieve(old.stripePaymentIntentId)
      if (payment.status === 'requires_payment_method') {
        result = { cardPaymentId: old.id, clientSecret: payment.client_secret! }
        continue
      }
    }
    // Already paid, and its webhook hasn't arrived yet.
    const paid = (await closeAndRecord(ctx, stripe, old.stripePaymentIntentId)) === 'succeeded'
    if (paid && same) return { cardPaymentId: old.id }
  }
  if (result === undefined) {
    const payment = await openPayment(stripe, customer, options.amountCents, options.description)
    try {
      result = { cardPaymentId: await options.save(payment.id), clientSecret: payment.client_secret! }
    } catch (error) {
      await closePayment(stripe, payment.id)
      throw error
    }
  }
  return { ...result, customerSessionClientSecret: await savedCardSession(stripe, customer) }
}

// Cancels a payment at Stripe and records it, or records it as paid if it
// already succeeded.
async function closeAndRecord(
  ctx: ActionCtx,
  stripe: Stripe,
  stripePaymentIntentId: string,
  options: { atDeadline?: boolean } = {},
) {
  const outcome = await closePayment(stripe, stripePaymentIntentId)
  if (outcome === 'succeeded') await recordSuccess(ctx, stripe, stripePaymentIntentId, options)
  else await ctx.runMutation(internal.payments.markCancelled, { stripePaymentIntentId })
  return outcome
}

/**
 * Opens the security deposit payment for a new group. The group is created
 * only once the payment succeeds.
 */
export const openCreate = action({
  args: { details: groupDetails },
  returns: openResult,
  handler: async (ctx, { details }): Promise<OpenResult> => {
    const { payer, open } = await ctx.runQuery(internal.payments.prepareCreate, { details })
    return await withStripe((stripe) =>
      openCardPayment(ctx, stripe, {
        payer,
        amountCents: details.contributionCents,
        description: DEPOSIT_DESCRIPTION,
        open,
        isSame: ({ groupDraft }) =>
          groupDraft !== undefined &&
          groupDraft.name === details.name &&
          groupDraft.contributionCents === details.contributionCents &&
          groupDraft.frequency === details.frequency &&
          groupDraft.memberCount === details.memberCount,
        save: (stripePaymentIntentId) =>
          ctx.runMutation(internal.payments.saveOpenCreate, { userId: payer.userId, stripePaymentIntentId, details }),
      }),
    )
  },
})

/**
 * Opens the security deposit payment for joining a group. The user becomes a
 * member only once the payment succeeds.
 */
export const openJoin = action({
  args: { groupId: v.id('groups') },
  returns: openResult,
  handler: async (ctx, { groupId }): Promise<OpenResult> => {
    const { payer, open, amountCents } = await ctx.runQuery(internal.payments.prepareJoin, { groupId })
    return await withStripe((stripe) =>
      openCardPayment(ctx, stripe, {
        payer,
        amountCents,
        description: DEPOSIT_DESCRIPTION,
        open,
        isSame: () => true,
        save: (stripePaymentIntentId) =>
          ctx.runMutation(internal.payments.saveOpenJoin, { userId: payer.userId, stripePaymentIntentId, groupId }),
      }),
    )
  },
})

/**
 * Opens the card payment for a contribution. The member is set to Paid only
 * once the payment succeeds.
 */
export const openContribution = action({
  args: { contributionId: v.id('contributions') },
  returns: openResult,
  handler: async (ctx, { contributionId }): Promise<OpenResult> => {
    const { payer, open, amountCents } = await ctx.runQuery(internal.payments.prepareContribution, {
      contributionId,
      source: 'card',
    })
    return await withStripe((stripe) =>
      openCardPayment(ctx, stripe, {
        payer,
        amountCents,
        description: CONTRIBUTION_DESCRIPTION,
        open,
        isSame: () => true,
        save: (stripePaymentIntentId) =>
          ctx.runMutation(internal.payments.saveOpenContribution, {
            userId: payer.userId,
            stripePaymentIntentId,
            contributionId,
          }),
      }),
    )
  },
})

// Paying from the wallet closes an open card payment for the same thing first.
async function closeBeforeWallet(ctx: ActionCtx, open: OpenPayment[]) {
  for (const { stripePaymentIntentId } of open) {
    try {
      await closeAndRecord(ctx, stripeClient(), stripePaymentIntentId)
    } catch (error) {
      console.error(`Closing the card payment ${stripePaymentIntentId} failed.`, error)
      throw new ConvexError({ code: 'CARD_PAYMENT_OPEN' })
    }
  }
}

/**
 * Pays a contribution from the wallet. An open card payment for it is closed
 * at Stripe first, so the member can't pay twice. If that card payment had
 * already succeeded, it's the one recorded, and the mutation then refuses the
 * wallet with CONTRIBUTION_PAID.
 */
export const payContributionFromWallet = action({
  args: { contributionId: v.id('contributions') },
  returns: v.null(),
  handler: async (ctx, { contributionId }): Promise<null> => {
    const { open } = await ctx.runQuery(internal.payments.prepareContribution, { contributionId, source: 'wallet' })
    await closeBeforeWallet(ctx, open)
    await ctx.runMutation(internal.contributions.payFromWallet, { contributionId })
    return null
  },
})

/**
 * Opens the card payment that repays a debt in full. An open one for another
 * amount is cancelled: a pot has repaid some of the debt since.
 */
export const openDebt = action({
  args: { debtId: v.id('debts') },
  returns: openResult,
  handler: async (ctx, { debtId }): Promise<OpenResult> => {
    const { payer, open, amountCents } = await ctx.runQuery(internal.payments.prepareDebt, { debtId, source: 'card' })
    return await withStripe((stripe) =>
      openCardPayment(ctx, stripe, {
        payer,
        amountCents,
        description: DEBT_DESCRIPTION,
        open,
        isSame: (payment) => payment.amountCents === amountCents,
        save: (stripePaymentIntentId) =>
          ctx.runMutation(internal.payments.saveOpenDebt, {
            userId: payer.userId,
            stripePaymentIntentId,
            debtId,
            amountCents,
          }),
      }),
    )
  },
})

/**
 * Repays a debt in full from the wallet, closing its open card payment first.
 * If that had already succeeded, it's the one recorded, and the mutation then
 * refuses the wallet with DEBT_REPAID.
 */
export const repayDebtFromWallet = action({
  args: { debtId: v.id('debts') },
  returns: v.null(),
  handler: async (ctx, { debtId }): Promise<null> => {
    const { open } = await ctx.runQuery(internal.payments.prepareDebt, { debtId, source: 'wallet' })
    await closeBeforeWallet(ctx, open)
    await ctx.runMutation(internal.debts.repayFromWallet, { debtId })
    return null
  },
})

/**
 * The payout deadline's card check (build spec section 4). First, every open
 * card payment for the contributions due is checked at once: one that
 * succeeded is recorded Paid, and any other is cancelled and stays Unpaid.
 * Then SR1 (Autopay) charges saved cards. Then the payout deadline runs. If
 * Stripe gives no clear answer for any of them, this throws before the payout
 * deadline runs, and the safety check tries again within a minute. Nobody is
 * marked Missed in the meantime, and no card is charged twice.
 */
export const checkCardsAtDeadline = internalAction({
  args: { dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { dueAt }): Promise<null> => {
    const open = await ctx.runQuery(internal.payouts.openCardPayments, { dueAt })
    const stripe = stripeClient()
    const results = await Promise.allSettled(open.map((id) => closeAndRecord(ctx, stripe, id, { atDeadline: true })))
    const failed = results.filter((r) => r.status === 'rejected')
    if (failed.length > 0) {
      throw new Error(`The payout deadline waits: ${failed.length} card payments couldn't be checked. ${failed[0].reason}`)
    }
    // Only after the card check, so a contribution it recorded Paid is never charged again.
    const charges = await ctx.runQuery(internal.autopay.cardCharges, { dueAt })
    const charged = await Promise.allSettled(charges.map((charge) => chargeAutopay(ctx, stripe, charge)))
    const unanswered = charged.filter((r) => r.status === 'rejected')
    if (unanswered.length > 0) {
      throw new Error(`The payout deadline waits: ${unanswered.length} autopay charges got no answer. ${unanswered[0].reason}`)
    }
    await ctx.runMutation(internal.events.runJob, { cardsCheckedFor: dueAt })
    return null
  },
})

type AutopayCharge = {
  contributionId: Id<'contributions'>
  stripeCustomerId: string
  stripePaymentMethodId: string
  amountCents: number
}

// One card autopay charge, recorded either way. Throws only when Stripe gives
// no clear answer.
async function chargeAutopay(ctx: ActionCtx, stripe: Stripe, charge: AutopayCharge) {
  const { contributionId } = charge
  let payment: Stripe.PaymentIntent
  try {
    payment = await chargeSavedCard(stripe, charge)
  } catch (error) {
    if (!isRefusal(error)) throw error
    console.warn(`Autopay for contribution ${contributionId} was declined.`, error)
    await ctx.runMutation(internal.autopay.recordCharge, {
      contributionId,
      stripePaymentIntentId: paymentIntentOfError(error) ?? `autopay-${contributionId}`,
      succeeded: false,
    })
    return
  }
  if (payment.status !== 'succeeded' && payment.status !== 'requires_payment_method' && payment.status !== 'canceled') {
    throw new Error(`Autopay for contribution ${contributionId} is still ${payment.status}`)
  }
  await ctx.runMutation(internal.autopay.recordCharge, {
    contributionId,
    stripePaymentIntentId: payment.id,
    succeeded: payment.status === 'succeeded',
  })
}

/** Cancels open payments that are no longer needed. One failure doesn't stop the rest. */
export const closeOpenPayments = internalAction({
  args: { stripePaymentIntentIds: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { stripePaymentIntentIds }): Promise<null> => {
    const stripe = stripeClient()
    for (const id of stripePaymentIntentIds) {
      try {
        await closeAndRecord(ctx, stripe, id)
      } catch (error) {
        console.error(`Closing the card payment ${id} failed.`, error)
      }
    }
    return null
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
  handler: async (ctx, { body, signature }): Promise<boolean> => {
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
      await recordSuccess(ctx, stripe, event.data.object.id, { eventId: event.id })
    }
    return true
  },
})
