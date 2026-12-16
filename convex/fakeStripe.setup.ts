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
  off_session?: boolean
}

type CreateParams = {
  amount: number
  customer?: string
  allowed_payment_method_types?: string[]
  // SR1 (Autopay): a saved card charged at once, while the member isn't there.
  payment_method?: string
  off_session?: boolean
  confirm?: boolean
}

type TransferParams = {
  amount: number
  currency: string
  destination: string
  description?: string
  metadata: Record<string, string>
}
type Transfer = TransferParams & { id: string }

export const WEBHOOK_SECRET = 'whsec_test'
export const CONNECTED_ACCOUNT = 'acct_shared_test'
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
  // Transfers made at Stripe, by idempotency key.
  transfers: new Map<string, Transfer>(),
  // Every call to transfers.create, answered or not.
  transferCalls: 0,
  // The answer to the next calls. noAnswer: nothing is made and no answer
  // comes back. lostAnswer: the transfer is made, but its answer is lost.
  transferAnswer: 'ok' as 'ok' | 'refuse' | 'noAnswer' | 'lostAnswer',
  // SR1 (Autopay) charges, by idempotency key: the payment, or the decline.
  autopay: new Map<string, { payment?: Payment; declined?: string }>(),
  // Every off-session charge call, answered or not.
  autopayCalls: 0,
  // The answer to the next charge calls. A saved card whose ID has 0341 is
  // declined, as Stripe's 4000 0000 0000 0341 card is once attached.
  autopayAnswer: 'ok' as 'ok' | 'noAnswer' | 'lostAnswer',
  // Runs while a charge is being made, to change things between the action and the mutation.
  duringAutopay: undefined as undefined | (() => Promise<unknown>),
}

export function resetStripe() {
  stripeState.payments.clear()
  stripeState.customers = []
  stripeState.nextId = 1
  stripeState.beforeCancel = undefined
  stripeState.duringCreate = undefined
  stripeState.transfers.clear()
  stripeState.transferCalls = 0
  stripeState.transferAnswer = 'ok'
  stripeState.autopay.clear()
  stripeState.autopayCalls = 0
  stripeState.autopayAnswer = 'ok'
  stripeState.duringAutopay = undefined
  vi.stubEnv('STRIPE_CONNECTED_ACCOUNT_ID', CONNECTED_ACCOUNT)
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET)
}

export class FakeStripe {
  webhooks = real.webhooks
  transfers = {
    create: async (params: TransferParams, options: { idempotencyKey: string }) => {
      stripeState.transferCalls++
      if (stripeState.transferAnswer === 'noAnswer') {
        throw new RealStripe.errors.StripeConnectionError({ message: 'An error occurred with our connection to Stripe.' })
      }
      if (stripeState.transferAnswer === 'refuse') {
        throw new RealStripe.errors.StripeInvalidRequestError({ message: 'No such destination', statusCode: 400 })
      }
      // The same key gets the same transfer back, as at Stripe.
      const existing = stripeState.transfers.get(options.idempotencyKey)
      if (existing) return { ...existing }
      const transfer = { id: `tr_${stripeState.nextId++}`, ...params }
      stripeState.transfers.set(options.idempotencyKey, transfer)
      if (stripeState.transferAnswer === 'lostAnswer') {
        throw new RealStripe.errors.StripeConnectionError({ message: 'An error occurred with our connection to Stripe.' })
      }
      return { ...transfer }
    },
  }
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
    create: async (params: CreateParams, options?: { idempotencyKey?: string }) => {
      if (params.confirm) return await chargeSaved(params, options?.idempotencyKey)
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

const noAnswer = () =>
  new RealStripe.errors.StripeConnectionError({ message: 'An error occurred with our connection to Stripe.' })

const declineOf = (id: string) =>
  new RealStripe.errors.StripeCardError({
    message: 'Your card was declined.',
    statusCode: 402,
    code: 'card_declined',
    payment_intent: { id },
  } as ConstructorParameters<typeof RealStripe.errors.StripeCardError>[0])

// An off-session charge of a saved card. The same idempotency key gets the
// first try's answer back, as at Stripe.
async function chargeSaved(params: CreateParams, key: string | undefined) {
  stripeState.autopayCalls++
  if (!key) throw new Error('An autopay charge needs an idempotency key')
  if (!params.off_session || !params.payment_method || !params.customer) {
    throw new Error('An autopay charge is off-session, with a saved card and its customer')
  }
  if (stripeState.autopayAnswer === 'noAnswer') throw noAnswer()
  await stripeState.duringAutopay?.()
  let done = stripeState.autopay.get(key)
  if (done === undefined) {
    const id = `pi_${stripeState.nextId++}`
    const declined = params.payment_method.includes('0341')
    const payment: Payment = {
      id,
      client_secret: `${id}_secret`,
      amount: params.amount,
      customer: params.customer,
      status: declined ? 'requires_payment_method' : 'succeeded',
      payment_method: {
        id: params.payment_method,
        customer: params.customer,
        card: { brand: 'visa', last4: declined ? '0341' : '0077' },
      },
      allowed_payment_method_types: params.allowed_payment_method_types,
      off_session: true,
    }
    stripeState.payments.set(id, payment)
    done = declined ? { declined: id } : { payment }
    stripeState.autopay.set(key, done)
  }
  if (stripeState.autopayAnswer === 'lostAnswer') throw noAnswer()
  if (done.declined !== undefined) throw declineOf(done.declined)
  return { ...done.payment! }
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
