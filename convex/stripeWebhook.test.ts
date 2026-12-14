// Card payments and Stripe webhooks: each payment is recorded exactly once,
// and a late security deposit goes to the user's wallet.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import { deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import {
  addUser,
  createByCard,
  createByWallet,
  details,
  expectWalletsAddUp,
  finishJobs,
  joinByWallet,
  newTest,
  openJoin,
  paymentIntentOf,
  readAll,
  walletOf,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

beforeEach(resetStripe)
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('webhook', () => {
  test('a wrong signature is refused with 400, and nothing is recorded', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const { cardPaymentId } = await ava.as.action(api.paymentsActions.openCreate, { details: details() })
    const paymentIntentId = await paymentIntentOf(t, cardPaymentId)
    payByCard(paymentIntentId)
    expect(await deliver(t, paymentIntentId, { secret: 'whsec_wrong' })).toBe(400)
    expect((await t.fetch('/stripe/webhook', { method: 'POST', body: '{}' })).status).toBe(400)
    log.mockRestore()
    const { groups, stripeEvents } = await readAll(t)
    expect([groups, stripeEvents]).toEqual([[], []])
  })

  test('the same event twice, and a second event for the same payment, are recorded once', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const { paymentIntentId } = await createByCard(t, ava)
    const before = await readAll(t)

    expect(await deliver(t, paymentIntentId)).toBe(200)
    expect(await readAll(t)).toEqual(before)

    expect(await deliver(t, paymentIntentId, { eventId: 'evt_another' })).toBe(200)
    const after = await readAll(t)
    expect({ ...after, stripeEvents: [] }).toEqual({ ...before, stripeEvents: [] })
    expect(after.stripeEvents.map((e) => e.eventId)).toEqual([`evt_${paymentIntentId}`, 'evt_another'])
  })

  test("a payment MoneyPot doesn't know (the seed charge) is ignored", async () => {
    const t = newTest()
    stripeState.payments.set('pi_seed', {
      id: 'pi_seed',
      client_secret: 's',
      amount: 25_000,
      customer: null,
      status: 'succeeded',
      payment_method: null,
    })
    expect(await deliver(t, 'pi_seed')).toBe(200)
    const { entries, groups } = await readAll(t)
    expect([entries, groups]).toEqual([[], []])
  })

  test('other event types change nothing', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const { cardPaymentId } = await ava.as.action(api.paymentsActions.openCreate, { details: details() })
    const paymentIntentId = await paymentIntentOf(t, cardPaymentId)
    expect(await deliver(t, paymentIntentId, { type: 'payment_intent.payment_failed' })).toBe(200)
    expect((await readAll(t)).groups).toEqual([])
  })
})

describe('saved cards', () => {
  test('a card is saved (Stripe ID, brand, last four) only when the user chose to', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    await createByCard(t, ava, { name: 'Not saved' })
    expect((await readAll(t)).savedCards).toEqual([])
    const { paymentIntentId } = await createByCard(t, ava, { name: 'Saved' }, { save: true })
    expect((await readAll(t)).savedCards).toMatchObject([
      { userId: ava.userId, stripePaymentMethodId: `pm_${paymentIntentId}`, brand: 'visa', last4: '0077' },
    ])
  })
})

describe('whose payment', () => {
  test("another user can't see a card payment", async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const ben = await addUser(t, 'Ben')
    const { cardPaymentId } = await ava.as.action(api.paymentsActions.openCreate, { details: details() })
    expect(await ben.as.query(api.payments.status, { cardPaymentId })).toBeNull()
  })
})

describe('a late security deposit for a new group', () => {
  test('paid after reaching 5 groups in another tab: no group, and the money goes to the wallet', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 25_000)
    const { cardPaymentId } = await ava.as.action(api.paymentsActions.openCreate, { details: details({ name: 'Late' }) })
    for (let i = 1; i <= 5; i++) {
      await ava.as.mutation(api.groups.createWithWallet, { details: details({ name: `Group ${i}` }) })
    }
    expect(await walletOf(t, ava)).toBe(0)
    const paymentIntentId = await paymentIntentOf(t, cardPaymentId)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)

    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toEqual({
      status: 'succeeded',
      outcome: 'toWallet',
      groupId: undefined,
      amountCents: 5_000,
    })
    expect(await walletOf(t, ava)).toBe(5_000)
    const { groups, deposits, entries } = await readAll(t)
    expect(groups).toHaveLength(5)
    expect(deposits).toHaveLength(5)
    // Two entries, only in Ava's own transaction history (no group).
    const late = entries.filter((e) => e.cardPaymentId === cardPaymentId)
    expect(late).toMatchObject([
      { kind: 'securityDeposit', amountCents: 5_000, fromKind: 'card', toKind: 'securityDeposit' },
      { kind: 'refund', amountCents: 5_000, fromKind: 'securityDeposit', toKind: 'wallet', toUserId: ava.userId },
    ])
    expect(late.every((e) => e.groupId === undefined)).toBe(true)
    await expectWalletsAddUp(t)
  })

  test('a payment that succeeds while changed details try to cancel it is still recorded', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    await ava.as.action(api.paymentsActions.openCreate, { details: details() })
    stripeState.beforeCancel = (id) => payByCard(id)
    await ava.as.action(api.paymentsActions.openCreate, { details: details({ name: 'Changed' }) })
    const { groups, cardPayments } = await readAll(t)
    expect(groups.map((g) => g.name)).toEqual(['Demo Group'])
    expect(cardPayments.map((p) => p.status)).toEqual(['succeeded', 'open'])
  })
})

// Build check 1. Ben pays by card for a place that Casey just took.
async function lastPlace() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 50_000)
  const ben = await addUser(t, 'Ben')
  const casey = await addUser(t, 'Casey', 50_000)
  const group = await createByWallet(ava, { memberCount: 2 })
  return { t, ava, ben, casey, group, payment: await openJoin(t, ben, group) }
}

async function expectBenRefunded({ t, ben, group, payment }: Awaited<ReturnType<typeof lastPlace>>) {
  expect((await ben.as.query(api.payments.status, { cardPaymentId: payment.cardPaymentId }))!.outcome).toBe('toWallet')
  expect(await walletOf(t, ben)).toBe(5_000)
  expect(await ben.as.query(api.groups.page, { groupId: group.groupId })).toBeNull()
  const { entries, deposits } = await readAll(t)
  expect(deposits.some((d) => d.userId === ben.userId)).toBe(false)
  const late = entries.filter((e) => e.cardPaymentId === payment.cardPaymentId)
  expect(late.map((e) => [e.kind, e.fromKind, e.toKind, e.amountCents, e.groupId])).toEqual([
    ['securityDeposit', 'card', 'securityDeposit', 5_000, undefined],
    ['refund', 'securityDeposit', 'wallet', 5_000, undefined],
  ])
  await expectWalletsAddUp(t)
}

describe('build check 1: a late card security deposit for a group that just filled', () => {
  test("paid before the start's cancel reaches Stripe: the money goes to Ben's wallet, and he isn't added", async () => {
    const s = await lastPlace()
    payByCard(s.payment.paymentIntentId)
    await joinByWallet(s.casey, s.group)
    await finishJobs(s.t)
    await expectBenRefunded(s)
    // The webhook arriving afterwards changes nothing.
    await deliver(s.t, s.payment.paymentIntentId)
    await expectBenRefunded(s)
    // Nobody in the group sees Ben in the ledger.
    const page = (await s.ava.as.query(api.groups.page, { groupId: s.group.groupId }))!
    expect(page.status).toBe('active')
    expect(page.ledger.map((e) => e.name)).toEqual(['Casey', 'Ava'])
  })

  test('the webhook arriving first gives the same result', async () => {
    const s = await lastPlace()
    payByCard(s.payment.paymentIntentId)
    await joinByWallet(s.casey, s.group)
    await deliver(s.t, s.payment.paymentIntentId)
    await finishJobs(s.t)
    await expectBenRefunded(s)
  })

  test('not paid yet: the payment is cancelled at Stripe, with no charge', async () => {
    const s = await lastPlace()
    await joinByWallet(s.casey, s.group)
    await finishJobs(s.t)
    expect(stripeState.payments.get(s.payment.paymentIntentId)!.status).toBe('canceled')
    expect(await s.ben.as.query(api.payments.status, { cardPaymentId: s.payment.cardPaymentId })).toMatchObject({ status: 'cancelled' })
    expect(await walletOf(s.t, s.ben)).toBe(0)
  })

  test('two cards paid for the last place: the first recorded joins, the other goes to the wallet', async () => {
    const s = await lastPlace()
    const dana = await addUser(s.t, 'Dana')
    const danaPayment = await openJoin(s.t, dana, s.group)
    payByCard(s.payment.paymentIntentId)
    payByCard(danaPayment.paymentIntentId)
    await deliver(s.t, danaPayment.paymentIntentId)
    await deliver(s.t, s.payment.paymentIntentId)
    await finishJobs(s.t)
    await expectBenRefunded(s)
    expect(await walletOf(s.t, dana)).toBe(0)
    expect((await dana.as.query(api.groups.page, { groupId: s.group.groupId }))!.members).toHaveLength(2)
  })

  test('a group that starts while the card form is opening: the new payment is cancelled', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben')
    const casey = await addUser(t, 'Casey', 50_000)
    const group = await createByWallet(ava, { memberCount: 2 })
    await ben.as.mutation(api.invites.enterCode, { code: group.code })
    stripeState.duringCreate = () => joinByWallet(casey, group)
    await expect(ben.as.action(api.paymentsActions.openJoin, { groupId: group.groupId })).rejects.toThrow('GROUP_NOT_JOINING')
    expect([...stripeState.payments.values()].map((p) => p.status)).toEqual(['canceled'])
  })
})

describe('other late security deposits for joining', () => {
  test('already a member (paid from the wallet in another tab): the card money goes to the wallet', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 15_000)
    const group = await createByWallet(ava)
    const { paymentIntentId } = await openJoin(t, ben, group)
    payByCard(paymentIntentId)
    await ben.as.mutation(api.invites.acceptWithWallet, { groupId: group.groupId })
    await finishJobs(t)
    expect(await walletOf(t, ben)).toBe(15_000)
    expect((await readAll(t)).memberships).toHaveLength(2)
    await expectWalletsAddUp(t)
  })

  test('declined in another tab: not added, and the money goes to the wallet', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben')
    const group = await createByWallet(ava)
    const { paymentIntentId } = await openJoin(t, ben, group)
    payByCard(paymentIntentId)
    await ben.as.mutation(api.invites.decline, { groupId: group.groupId })
    await finishJobs(t)
    expect(await walletOf(t, ben)).toBe(5_000)
    expect((await readAll(t)).memberships).toHaveLength(1)
  })
})
