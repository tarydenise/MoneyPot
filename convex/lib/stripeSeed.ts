'use node'

import Stripe from 'stripe'

// The Stripe side of the seed. Kept apart from the Convex functions so tests
// can replace it without calling Stripe.

// Stripe's test payment method for card 4000 0000 0000 0077: the money is
// available immediately.
const CARD_0077 = 'pm_card_bypassPending'
export const SEED_CHARGE_CENTS = 25_000

export type SeedPerson = {
  userId: string
  email: string
  name: string
  stripeCustomerId?: string
}

export type SeedCard = { stripePaymentMethodId: string; brand: string; last4: string }

export type SeedStripeResult = {
  ava: { stripeCustomerId: string; card: SeedCard }
  ben: { stripeCustomerId: string; card: SeedCard }
  seedChargeId: string
}

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set on this Convex deployment')
  return new Stripe(key)
}

// Reuses the customer when it still exists at Stripe, otherwise makes one.
async function ensureCustomer(stripe: Stripe, person: SeedPerson): Promise<string> {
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

// Leaves the customer with exactly one saved card, the 0077 card.
async function ensureOnly0077Card(stripe: Stripe, customerId: string): Promise<SeedCard> {
  const cards = await stripe.customers.listPaymentMethods(customerId, { type: 'card', limit: 100 })
  let keep: Stripe.PaymentMethod | undefined
  for (const pm of cards.data) {
    if (keep === undefined && pm.card?.last4 === '0077') {
      keep = pm
    } else {
      await stripe.paymentMethods.detach(pm.id)
    }
  }
  if (keep === undefined) {
    const setup = await stripe.setupIntents.create({
      customer: customerId,
      payment_method: CARD_0077,
      allowed_payment_method_types: ['card'],
      usage: 'off_session',
      confirm: true,
    })
    if (setup.status !== 'succeeded' || typeof setup.payment_method !== 'string') {
      throw new Error(`Saving the 0077 card failed (${setup.status})`)
    }
    keep = await stripe.paymentMethods.retrieve(setup.payment_method)
  }
  return {
    stripePaymentMethodId: keep.id,
    brand: keep.card?.brand ?? 'visa',
    last4: keep.card?.last4 ?? '0077',
  }
}

/** Customers and saved cards for Ava and Ben, then the $250 test charge. */
export async function prepareSeedStripe(people: {
  ava: SeedPerson
  ben: SeedPerson
}): Promise<SeedStripeResult> {
  const stripe = stripeClient()
  const result: Partial<SeedStripeResult> = {}
  for (const key of ['ava', 'ben'] as const) {
    const stripeCustomerId = await ensureCustomer(stripe, people[key])
    const card = await ensureOnly0077Card(stripe, stripeCustomerId)
    result[key] = { stripeCustomerId, card }
  }
  // Backs the seeded wallets (Ben $150 + Casey $100), so withdrawals can be paid.
  const charge = await stripe.paymentIntents.create({
    amount: SEED_CHARGE_CENTS,
    currency: 'usd',
    payment_method: CARD_0077,
    allowed_payment_method_types: ['card'],
    confirm: true,
    description: 'MoneyPot seed: backs the seeded wallets',
  })
  if (charge.status !== 'succeeded') {
    throw new Error(`The $250 seed charge failed (${charge.status})`)
  }
  return { ...(result as Omit<SeedStripeResult, 'seedChargeId'>), seedChargeId: charge.id }
}
