'use node'

import Stripe from 'stripe'

// The Stripe client and the calls behind card payments. Only Convex actions
// use this file, so the secret key never reaches the browser.

export function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set on this Convex deployment')
  return new Stripe(key)
}

export type StripePerson = {
  userId: string
  email: string
  name: string
  stripeCustomerId?: string
}

/** Each user has one Stripe customer: reuses it while it exists, otherwise makes one. */
export async function ensureCustomer(stripe: Stripe, person: StripePerson): Promise<string> {
  if (person.stripeCustomerId) {
    const existing = await stripe.customers.retrieve(person.stripeCustomerId)
    if (!existing.deleted) return existing.id
  }
  const created = await stripe.customers.create({
    email: person.email,
    name: person.name,
    metadata: { userId: person.userId },
  })
  return created.id
}

/** Opens a cards-only payment for the Payment Element to confirm. */
export async function openPayment(stripe: Stripe, customer: string, amount: number, description: string) {
  return await stripe.paymentIntents.create({
    amount,
    currency: 'usd',
    customer,
    allowed_payment_method_types: ['card'],
    description,
  })
}

/**
 * Lets the Payment Element show the customer's saved cards and the "save this
 * card" checkbox. The seeded cards were saved without a redisplay choice
 * ("unspecified"), which Stripe hides unless it's asked for.
 */
export async function savedCardSession(stripe: Stripe, customer: string): Promise<string> {
  const session = await stripe.customerSessions.create({
    customer,
    components: {
      payment_element: {
        enabled: true,
        features: {
          payment_method_redisplay: 'enabled',
          payment_method_redisplay_limit: 10,
          payment_method_allow_redisplay_filters: ['always', 'unspecified'],
          payment_method_save: 'enabled',
          // Autopay charges saved cards when the user isn't there.
          payment_method_save_usage: 'off_session',
        },
      },
    },
  })
  return session.client_secret
}

/**
 * Cancels a payment at Stripe, unless it already succeeded. Throws when the
 * payment is neither afterwards (for example still processing).
 */
export async function closePayment(stripe: Stripe, paymentIntentId: string): Promise<'cancelled' | 'succeeded'> {
  let payment = await stripe.paymentIntents.retrieve(paymentIntentId)
  if (payment.status !== 'succeeded' && payment.status !== 'canceled') {
    try {
      payment = await stripe.paymentIntents.cancel(paymentIntentId)
    } catch (error) {
      // It may have succeeded between the two calls.
      payment = await stripe.paymentIntents.retrieve(paymentIntentId)
      if (payment.status !== 'succeeded' && payment.status !== 'canceled') throw error
    }
  }
  return payment.status === 'succeeded' ? 'succeeded' : 'cancelled'
}

/**
 * SR1 (Autopay): charges a saved card while the member isn't there. The
 * idempotency key is per contribution, so trying again never charges twice:
 * Stripe answers with the first try's result. A decline throws Stripe's card
 * error.
 */
export async function chargeSavedCard(
  stripe: Stripe,
  charge: { contributionId: string; stripeCustomerId: string; stripePaymentMethodId: string; amountCents: number },
) {
  return await stripe.paymentIntents.create(
    {
      amount: charge.amountCents,
      currency: 'usd',
      customer: charge.stripeCustomerId,
      payment_method: charge.stripePaymentMethodId,
      allowed_payment_method_types: ['card'],
      off_session: true,
      confirm: true,
      description: 'MoneyPot contribution (autopay)',
      metadata: { contributionId: charge.contributionId },
    },
    { idempotencyKey: `autopay-${charge.contributionId}` },
  )
}

/** The payment a Stripe error is about, if it says. */
export function paymentIntentOfError(error: unknown): string | undefined {
  const raw = (error ?? {}) as { payment_intent?: { id?: unknown }; raw?: { payment_intent?: { id?: unknown } } }
  const id = raw.payment_intent?.id ?? raw.raw?.payment_intent?.id
  return typeof id === 'string' ? id : undefined
}

export type SavedCard = { stripePaymentMethodId: string; brand: string; last4: string }

/** The card a payment used, if it's saved on the customer. */
export async function savedCardOf(stripe: Stripe, paymentIntentId: string): Promise<SavedCard | undefined> {
  const payment = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['payment_method'] })
  const method = payment.payment_method
  if (method === null || typeof method === 'string' || !method.card) return undefined
  const ownerId = typeof method.customer === 'string' ? method.customer : method.customer?.id
  const customerId = typeof payment.customer === 'string' ? payment.customer : payment.customer?.id
  if (!ownerId || ownerId !== customerId) return undefined
  return { stripePaymentMethodId: method.id, brand: method.card.brand, last4: method.card.last4 }
}

/**
 * Sends a withdrawal to the shared connected account. The idempotency key is
 * the withdrawal's own ID, so trying again never sends twice: Stripe returns
 * the transfer it already made.
 */
export async function sendTransfer(
  stripe: Stripe,
  withdrawal: { transferId: string; userId: string; amountCents: number },
): Promise<string> {
  const destination = process.env.STRIPE_CONNECTED_ACCOUNT_ID
  if (!destination) throw new Error('STRIPE_CONNECTED_ACCOUNT_ID is not set on this Convex deployment')
  const transfer = await stripe.transfers.create(
    {
      amount: withdrawal.amountCents,
      currency: 'usd',
      destination,
      description: 'MoneyPot withdrawal',
      metadata: { userId: withdrawal.userId, transferId: withdrawal.transferId },
    },
    { idempotencyKey: withdrawal.transferId },
  )
  return transfer.id
}

/**
 * True when Stripe clearly said no, so nothing was sent. A connection error,
 * a Stripe server error, a rate limit or an idempotency conflict (another try
 * still running) isn't a clear answer.
 */
export function isRefusal(error: unknown): boolean {
  const { statusCode, code, rawType } = (error ?? {}) as { statusCode?: unknown; code?: unknown; rawType?: unknown }
  if (typeof statusCode !== 'number' || statusCode < 400 || statusCode >= 500) return false
  // Stripe can send a rate limit as a 400.
  if (statusCode === 409 || statusCode === 429 || code === 'rate_limit') return false
  return rawType !== 'idempotency_error'
}
