// An in-memory Stripe for tests. The webhook signature check is Stripe's own.
// Convex doesn't deploy files with two dots in the name.
import { vi } from 'vitest'

type Payment = {
  id: string
  client_secret: string
  amount: number
  customer: string | null
  status: 'requires_payment_method' | 'succeeded' | 'canceled'
  payment_method: { id: string; customer: string | null; card: { brand: string; last4: string } } | null
  allowed_payment_method_types?: string[]
}

export const WEBHOOK_SECRET = 'whsec_test'
const { default: RealStripe } = await vi.importActual<typeof import('stripe')>('stripe')
const real = new RealStripe('sk_test_fake')

export const stripeState = {
  payments: new Map<string, Payment>(),
  customers: [] as string[],
  nextId: 1,
  // Runs just before a cancel reaches Stripe, to test races.
  beforeCancel: undefined as undefined | ((id: string) => void),
  // Runs while a new payment is being made at Stripe.
  duringCreate: undefined as undefined | (() => Promise<unknown>),
}

export function resetStripe() {
  stripeState.payments.clear()
  stripeState.customers = []
  stripeState.nextId = 1
  stripeState.beforeCancel = undefined
  stripeState.duringCreate = undefined
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET)
}

export class FakeStripe {
  webhooks = real.webhooks
  customers = {
    retrieve: async (id: string) => ({ id }),
    create: async () => {
      const id = `cus_${stripeState.nextId++}`
      stripeState.customers.push(id)
      return { id }
    },
  }
  customerSessions = { create: async () => ({ client_secret: 'cuss_secret' }) }
  paymentIntents = {
    create: async (params: { amount: number; customer?: string; allowed_payment_method_types?: string[] }) => {
      await stripeState.duringCreate?.()
      const id = `pi_${stripeState.nextId++}`
      const payment: Payment = {
        id,
        client_secret: `${id}_secret`,
        amount: params.amount,
        customer: params.customer ?? null,
        status: 'requires_payment_method',
        payment_method: null,
        allowed_payment_method_types: params.allowed_payment_method_types,
      }
      stripeState.payments.set(id, payment)
      return { ...payment }
    },
    retrieve: async (id: string) => ({ ...stripeState.payments.get(id)! }),
    cancel: async (id: string) => {
      stripeState.beforeCancel?.(id)
      const payment = stripeState.payments.get(id)!
      if (payment.status === 'succeeded') throw new Error("You can't cancel a payment that succeeded")
      payment.status = 'canceled'
      return { ...payment }
    },
  }
}

/** The user's card is charged at Stripe. MoneyPot hears about it from deliver(). */
export function payByCard(paymentIntentId: string, { save = false } = {}) {
  const payment = stripeState.payments.get(paymentIntentId)!
  if (payment.status !== 'requires_payment_method') throw new Error(`Payment is ${payment.status}`)
  payment.status = 'succeeded'
  payment.payment_method = {
    id: `pm_${paymentIntentId}`,
    customer: save ? payment.customer : null,
    card: { brand: 'visa', last4: '0077' },
  }
}

/** The card is declined at Stripe. The payment stays open, so another card can be tried. */
export function declineCard(paymentIntentId: string) {
  const payment = stripeState.payments.get(paymentIntentId)!
  if (payment.status !== 'requires_payment_method') throw new Error(`Payment is ${payment.status}`)
}

export const charged = () => [...stripeState.payments.values()].filter((p) => p.status === 'succeeded')

/** Stripe sends payment_intent.succeeded to the webhook. Returns the HTTP status. */
export async function deliver(
  t: { fetch: (path: string, init: RequestInit) => Promise<Response> },
  paymentIntentId: string,
  { eventId = `evt_${paymentIntentId}`, secret = WEBHOOK_SECRET, type = 'payment_intent.succeeded' } = {},
) {
  const payload = JSON.stringify({ id: eventId, object: 'event', type, data: { object: { id: paymentIntentId } } })
  const signature = await real.webhooks.generateTestHeaderStringAsync({ payload, secret })
  const response = await t.fetch('/stripe/webhook', {
    method: 'POST',
    headers: { 'stripe-signature': signature },
    body: payload,
  })
  return response.status
}
