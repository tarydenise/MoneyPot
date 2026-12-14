// Saved cards on reset: every run leaves Ava's and Ben's Stripe customers with
// exactly one card, the 0077 card, and a Stripe failure is never ignored.
// The real seed code runs here against an in-memory Stripe.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { prepareSeedStripe } from './lib/stripeSeed'

type Card = { id: string; customer: string | null; card: { brand: string; last4: string } }

const PAGE_SIZE = 2

const fake = vi.hoisted(() => ({
  cards: [] as Card[],
  charges: [] as { amount: number }[],
  detach: 'works' as 'works' | 'fails' | 'does nothing',
  nextId: 1,
}))

vi.mock('stripe', () => ({
  default: class {
    customers = {
      retrieve: async (id: string) => ({ id }),
      create: async () => ({ id: `cus_new_${fake.nextId++}` }),
      // Like Stripe: .data holds only the first page; iterating gets them all.
      listPaymentMethods: (customer: string) => {
        const all = fake.cards.filter((c) => c.customer === customer)
        return Object.assign(Promise.resolve({ data: all.slice(0, PAGE_SIZE) }), {
          async *[Symbol.asyncIterator]() {
            yield* all
          },
        })
      },
    }
    paymentMethods = {
      retrieve: async (id: string) => fake.cards.find((c) => c.id === id),
      detach: async (id: string) => {
        if (fake.detach === 'fails') throw new Error('Stripe refused the detach')
        if (fake.detach === 'works') fake.cards.find((c) => c.id === id)!.customer = null
      },
    }
    setupIntents = {
      create: async ({ customer }: { customer: string }) => {
        const id = `pm_new_${fake.nextId++}`
        fake.cards.push({ id, customer, card: { brand: 'visa', last4: '0077' } })
        return { status: 'succeeded', payment_method: id }
      },
    }
    paymentIntents = {
      create: async ({ amount }: { amount: number }) => {
        fake.charges.push({ amount })
        return { id: `pi_${fake.nextId++}`, status: 'succeeded' }
      },
    }
  },
}))

const people = {
  ava: { userId: 'u_ava', email: 'ava@example.com', name: 'Ava', stripeCustomerId: 'cus_ava' },
  ben: { userId: 'u_ben', email: 'ben@example.com', name: 'Ben', stripeCustomerId: 'cus_ben' },
}

function addCard(id: string, customer: string, last4: string) {
  fake.cards.push({ id, customer, card: { brand: 'visa', last4 } })
}
const attached = (customer: string) =>
  fake.cards.filter((c) => c.customer === customer).map((c) => [c.id, c.card.last4])

beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake')
  fake.cards = []
  fake.charges = []
  fake.detach = 'works'
  addCard('pm_ava_0077', 'cus_ava', '0077')
  addCard('pm_ben_0077', 'cus_ben', '0077')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('saved cards at Stripe', () => {
  test('every card other than the 0077 card is detached, for Ava and Ben', async () => {
    addCard('pm_ava_0341', 'cus_ava', '0341')
    addCard('pm_ben_4242', 'cus_ben', '4242')
    addCard('pm_ben_0341', 'cus_ben', '0341')

    const result = await prepareSeedStripe(people)

    expect(attached('cus_ava')).toEqual([['pm_ava_0077', '0077']])
    expect(attached('cus_ben')).toEqual([['pm_ben_0077', '0077']])
    expect(result.ava).toEqual({
      stripeCustomerId: 'cus_ava',
      card: { stripePaymentMethodId: 'pm_ava_0077', brand: 'visa', last4: '0077' },
    })
    expect(result.ben.card.stripePaymentMethodId).toBe('pm_ben_0077')
    expect(fake.charges).toEqual([{ amount: 25_000 }])
  })

  test('a second 0077 card is detached too', async () => {
    addCard('pm_ava_0077_again', 'cus_ava', '0077')
    await prepareSeedStripe(people)
    expect(attached('cus_ava')).toEqual([['pm_ava_0077', '0077']])
  })

  test("cards past Stripe's first page are detached too", async () => {
    for (let i = 0; i < PAGE_SIZE * 2; i++) addCard(`pm_ava_extra_${i}`, 'cus_ava', '0341')
    await prepareSeedStripe(people)
    expect(attached('cus_ava')).toEqual([['pm_ava_0077', '0077']])
  })

  test('a new 0077 card is saved when the old one is gone', async () => {
    fake.cards = []
    addCard('pm_ava_0341', 'cus_ava', '0341')
    const result = await prepareSeedStripe(people)
    expect(attached('cus_ava')).toEqual([[result.ava.card.stripePaymentMethodId, '0077']])
    expect(attached('cus_ben')).toEqual([[result.ben.card.stripePaymentMethodId, '0077']])
  })
})

describe('Stripe failures', () => {
  test('a refused detach stops the seed, with no $250 charge', async () => {
    addCard('pm_ava_0341', 'cus_ava', '0341')
    fake.detach = 'fails'
    await expect(prepareSeedStripe(people)).rejects.toThrow('Stripe refused the detach')
    expect(fake.charges).toEqual([])
  })

  test('a card still attached after the detach stops the seed, with no $250 charge', async () => {
    addCard('pm_ava_0341', 'cus_ava', '0341')
    fake.detach = 'does nothing'
    await expect(prepareSeedStripe(people)).rejects.toThrow(/cus_ava should have only the 0077 card.*pm_ava_0341 \(0341\)/)
    expect(fake.charges).toEqual([])
  })
})
