// MH4 (Contributions): the Testing criteria in SRS Section 4, plus the 2-day
// reminder (build spec section 3) and never charging a member twice (section 4).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import { charged, declineCard, deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import { DAY_MS, ROOM_MS, mountainMinuteOfDay, mountainParts } from './lib/time'
import {
  addUser,
  contributionOf,
  expectWalletsAddUp,
  newTest,
  openContribution,
  pageOf,
  payFromWallet,
  readAll,
  runDue,
  startGroupOf,
  walletOf,
  type T,
  type TestUser,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

// Wednesday Dec 16, 2026, 3:00 PM Mountain. The payout deadline is 11:45 AM,
// so round 1 of a weekly group is due Wednesday Dec 23, 11:45 AM.
const START = Date.parse('2026-12-16T22:00:00Z')
const DUE = Date.parse('2026-12-23T18:45:00Z')
const REMINDER = Date.parse('2026-12-21T18:45:00Z')

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

// As in the SRS Demo once Demo Group has started: Ava $0, Ben $100.
async function demoGroup() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 5_000)
  const ben = await addUser(t, 'Ben', 15_000)
  const groupId = await startGroupOf(ava, [ben])
  return { t, ava, ben, groupId }
}

const contributionEntries = async (t: T) => (await readAll(t)).entries.filter((e) => e.kind === 'contribution')

/** Nobody has paid: everyone is Unpaid, the group balance is $0 and no contribution entry exists. */
async function expectNothingPaid(t: T) {
  const { contributions, groups } = await readAll(t)
  expect(contributions.every((c) => c.status === 'unpaid' && c.paidAt === undefined)).toBe(true)
  expect(groups.every((g) => g.balanceCents === 0)).toBe(true)
  expect(await contributionEntries(t)).toEqual([])
  await expectWalletsAddUp(t)
}

describe('card or wallet payment: Paid, and the group balance rises by the contribution', () => {
  test('the SRS Demo: Ava by card, Ben from his wallet; both Paid, balance $100, Ben $100 → $50', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    expect(await walletOf(t, ben)).toBe(10_000)

    const { cardPaymentId, paymentIntentId, contributionId } = await openContribution(t, ava, groupId)
    expect(stripeState.payments.get(paymentIntentId)).toMatchObject({ amount: 5_000, allowed_payment_method_types: ['card'] })
    await expectNothingPaid(t)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)
    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toEqual({ status: 'succeeded', outcome: 'paid', groupId, amountCents: 5_000 })

    let page = await pageOf(ben, groupId)
    expect(page.balanceCents).toBe(5_000)
    expect(page.members.map((m) => [m.name, m.paidThisRound])).toEqual([['Ava', true], ['Ben', false]])
    await expectWalletsAddUp(t)

    await payFromWallet(ben, groupId)
    page = await pageOf(ava, groupId)
    expect(page.balanceCents).toBe(10_000)
    expect(page.members.every((m) => m.paidThisRound)).toBe(true)
    expect(await walletOf(t, ben)).toBe(5_000)
    expect(await walletOf(t, ava)).toBe(0)
    expect(page.ledger.slice(0, 2).map((e) => [e.kind, e.name, e.amountCents, e.paidOut]).sort()).toEqual([
      ['contribution', 'Ava', 5_000, false],
      ['contribution', 'Ben', 5_000, false],
    ])

    const { contributions, rounds } = await readAll(t)
    expect(contributions.find((c) => c._id === contributionId)).toMatchObject({ status: 'paid', source: 'card', paidAt: expect.any(Number) })
    expect(await contributionEntries(t)).toMatchObject([
      { fromKind: 'card', fromUserId: ava.userId, toKind: 'group', groupId, roundId: rounds[0]._id, cardPaymentId },
      { fromKind: 'wallet', fromUserId: ben.userId, toKind: 'group', groupId, roundId: rounds[0]._id },
    ])
    await expectWalletsAddUp(t)
  })

  test("each member sees their own status, and the dashboard shows the current round's", async () => {
    const { ava, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)
    expect((await contributionOf(ben, groupId)).status).toBe('paid')
    expect((await contributionOf(ava, groupId)).status).toBe('unpaid')
    expect((await pageOf(ava, groupId)).myContributions).toMatchObject([{ round: 1, status: 'unpaid', coveredByDeposit: false }])
  })
})

describe('declined card', () => {
  test('stays Unpaid with nothing recorded, and another card then works', async () => {
    const { t, ava, groupId } = await demoGroup()
    const { paymentIntentId, cardPaymentId } = await openContribution(t, ava, groupId)
    declineCard(paymentIntentId)
    await deliver(t, paymentIntentId, { type: 'payment_intent.payment_failed', eventId: 'evt_declined' })
    await expectNothingPaid(t)

    // Going back and choosing Card again reuses the same payment.
    expect((await openContribution(t, ava, groupId)).cardPaymentId).toBe(cardPaymentId)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)
    expect((await contributionOf(ava, groupId)).status).toBe('paid')
    expect(charged()).toHaveLength(1)
  })
})

describe('refusals', () => {
  test('a wallet below the contribution: refused, and nothing changes', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 5_000)
    const ben = await addUser(t, 'Ben', 9_999)
    const groupId = await startGroupOf(ava, [ben])
    await expect(payFromWallet(ben, groupId)).rejects.toThrow('WALLET_TOO_LOW')
    expect(await walletOf(t, ben)).toBe(4_999)
    await expectNothingPaid(t)
  })

  test('a wallet that is too low leaves an open card form usable', async () => {
    const { t, ava, groupId } = await demoGroup()
    const { paymentIntentId } = await openContribution(t, ava, groupId)
    await expect(payFromWallet(ava, groupId)).rejects.toThrow('WALLET_TOO_LOW')
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('requires_payment_method')
  })

  test.each([0, 1, DAY_MS])('%i ms after the payout deadline: wallet and card refused, no charge', async (late) => {
    const { t, ava, ben, groupId } = await demoGroup()
    vi.setSystemTime(DUE + late)
    await expect(payFromWallet(ben, groupId)).rejects.toThrow('DEADLINE_PASSED')
    await expect(openContribution(t, ava, groupId)).rejects.toThrow('DEADLINE_PASSED')
    expect(stripeState.payments.size).toBe(0)
    expect(await walletOf(t, ben)).toBe(10_000)
    await expectNothingPaid(t)
  })

  test('1 second before the payout deadline: both accepted', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    vi.setSystemTime(DUE - 1_000)
    await payFromWallet(ben, groupId)
    const { paymentIntentId } = await openContribution(t, ava, groupId)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)
    expect((await pageOf(ava, groupId)).balanceCents).toBe(10_000)
  })

  test("the deadline follows MoneyPot's clock, not the server's", async () => {
    const { t, ben, groupId } = await demoGroup()
    await t.run(async (ctx) => ctx.db.insert('appClock', { offsetMs: DUE - START, deadlineMinuteOfDay: 705 }))
    await expect(payFromWallet(ben, groupId)).rejects.toThrow('DEADLINE_PASSED')
  })

  test('the deadline passing while the card form opens: refused, and the payment is cancelled', async () => {
    const { t, ava, groupId } = await demoGroup()
    stripeState.duringCreate = async () => vi.setSystemTime(DUE)
    await expect(openContribution(t, ava, groupId)).rejects.toThrow('DEADLINE_PASSED')
    expect([...stripeState.payments.values()].map((p) => p.status)).toEqual(['canceled'])
  })

  test('a contribution already paid', async () => {
    const { t, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)
    await expect(payFromWallet(ben, groupId)).rejects.toThrow('CONTRIBUTION_PAID')
    await expect(openContribution(t, ben, groupId)).rejects.toThrow('CONTRIBUTION_PAID')
    expect(await walletOf(t, ben)).toBe(5_000)
  })

  test("another member's contribution, a non-member and a logged-out caller", async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    const casey = await addUser(t, 'Casey', 50_000)
    const { id: contributionId } = await contributionOf(ava, groupId)
    for (const user of [ben, casey]) {
      expect(await user.as.query(api.contributions.toPay, { contributionId })).toBeNull()
      for (const pay of [api.paymentsActions.payContributionFromWallet, api.paymentsActions.openContribution]) {
        await expect(user.as.action(pay, { contributionId })).rejects.toThrow('CONTRIBUTION_NOT_FOUND')
      }
    }
    expect(await t.query(api.contributions.toPay, { contributionId })).toBeNull()
    await expect(t.action(api.paymentsActions.payContributionFromWallet, { contributionId })).rejects.toThrow('NOT_SIGNED_IN')
    await expectNothingPaid(t)
  })
})

describe('a payment reported twice by Stripe', () => {
  test('the same event twice, and a second event for the same payment, are recorded once', async () => {
    const { t, ava, groupId } = await demoGroup()
    const { paymentIntentId } = await openContribution(t, ava, groupId)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)
    await deliver(t, paymentIntentId)
    await deliver(t, paymentIntentId, { eventId: 'evt_another' })
    expect(await contributionEntries(t)).toHaveLength(1)
    expect((await pageOf(ava, groupId)).balanceCents).toBe(5_000)
    await expectWalletsAddUp(t)
  })
})

describe('a member is never charged twice for a contribution', () => {
  test('card form opened, then paid from the wallet: the card payment is cancelled', async () => {
    const { t, ben, groupId } = await demoGroup()
    const { paymentIntentId } = await openContribution(t, ben, groupId)
    await payFromWallet(ben, groupId)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(await walletOf(t, ben)).toBe(5_000)
    expect((await pageOf(ben, groupId)).balanceCents).toBe(5_000)
    expect(charged()).toEqual([])
  })

  test.each(['before the wallet payment', 'while it closes the card payment'])('the card succeeds %s: only the card is used', async (when) => {
    const { t, ben, groupId } = await demoGroup()
    const { paymentIntentId, contributionId } = await openContribution(t, ben, groupId)
    if (when.startsWith('before')) payByCard(paymentIntentId)
    else stripeState.beforeCancel = payByCard
    await expect(payFromWallet(ben, groupId)).rejects.toThrow('CONTRIBUTION_PAID')
    await deliver(t, paymentIntentId)
    expect(await walletOf(t, ben)).toBe(10_000)
    expect((await pageOf(ben, groupId)).balanceCents).toBe(5_000)
    expect((await readAll(t)).contributions.find((c) => c._id === contributionId)).toMatchObject({ status: 'paid', source: 'card' })
    expect(await contributionEntries(t)).toHaveLength(1)
    await expectWalletsAddUp(t)
  })

  test("Stripe can't close the card payment: the wallet is refused, and no money moves", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { t, ben, groupId } = await demoGroup()
    await openContribution(t, ben, groupId)
    stripeState.beforeCancel = () => {
      throw new Error('Stripe is down')
    }
    await expect(payFromWallet(ben, groupId)).rejects.toThrow('CARD_PAYMENT_OPEN')
    log.mockRestore()
    expect(await walletOf(t, ben)).toBe(10_000)
    await expectNothingPaid(t)
  })

  test('two tabs open card forms at the same moment: one payment is left open', async () => {
    const { t, ben, groupId } = await demoGroup()
    let other: Awaited<ReturnType<typeof openContribution>> | undefined
    stripeState.duringCreate = async () => {
      stripeState.duringCreate = undefined
      other = await openContribution(t, ben, groupId)
    }
    await expect(openContribution(t, ben, groupId)).rejects.toThrow('CARD_PAYMENT_OPEN')
    const open = [...stripeState.payments.values()].filter((p) => p.status === 'requires_payment_method')
    expect(open.map((p) => p.id)).toEqual([other!.paymentIntentId])
    // Trying again in the first tab picks up the same payment.
    expect((await openContribution(t, ben, groupId)).cardPaymentId).toBe(other!.cardPaymentId)
  })

  test('a card form opened while the wallet pays: the wallet mutation refuses', async () => {
    const { t, ben, groupId } = await demoGroup()
    const { contributionId } = await openContribution(t, ben, groupId)
    await expect(ben.as.mutation(internal.contributions.payFromWallet, { contributionId })).rejects.toThrow('CARD_PAYMENT_OPEN')
    await expectNothingPaid(t)
  })
})

describe("a card payment whose webhook arrives at or after the payout deadline, before the card check", () => {
  test('held: Unpaid, nothing recorded, and the card payment stays open', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { t, ava, groupId } = await demoGroup()
    const { paymentIntentId, cardPaymentId } = await openContribution(t, ava, groupId)
    vi.setSystemTime(DUE - 1)
    payByCard(paymentIntentId)
    vi.setSystemTime(DUE)
    expect(await deliver(t, paymentIntentId)).toBe(200)
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ status: 'open' })
    await expectNothingPaid(t)

    // The card check then settles it: Paid, at the payout deadline's own time.
    await runDue(t, DUE)
    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ status: 'succeeded', outcome: 'paid' })
    expect(await contributionEntries(t)).toMatchObject([{ amountCents: 5_000, at: DUE, fromUserId: ava.userId }])
  })
})

describe('payout deadline: the same Mountain Time clock time on both sides of a daylight saving change', () => {
  test.each([
    // Daylight saving starts on Mar 14, 2027 and ends on Nov 7, 2027.
    ['spring', '2027-03-02T22:00:00Z', ['2027-03-09T18:45:00.000Z', '2027-03-16T17:45:00.000Z'], [[3, 9], [3, 16]]],
    ['fall', '2027-10-26T21:00:00Z', ['2027-11-02T17:45:00.000Z', '2027-11-09T18:45:00.000Z'], [[11, 2], [11, 9]]],
  ])('%s: payout days are 11:45 AM on both sides', async (_, startedAt, expected, days) => {
    vi.setSystemTime(Date.parse(startedAt))
    const { t } = await demoGroup()
    const { rounds } = await readAll(t)
    expect(rounds.map((r) => new Date(r.dueAt).toISOString())).toEqual(expected)
    expect(rounds.map((r) => mountainMinuteOfDay(r.dueAt))).toEqual([705, 705])
    expect(rounds.map((r) => [mountainParts(r.dueAt).month, mountainParts(r.dueAt).day])).toEqual(days)
  })

  test('a round due March 16, after the change, can be paid until 11:45 AM and not from then on', async () => {
    vi.setSystemTime(Date.parse('2027-03-09T22:00:00Z'))
    const { t, ava, ben, groupId } = await demoGroup()
    const due = Date.parse('2027-03-16T17:45:00Z')
    vi.setSystemTime(due - 1_000)
    await payFromWallet(ben, groupId)
    vi.setSystemTime(due)
    await expect(openContribution(t, ava, groupId)).rejects.toThrow('DEADLINE_PASSED')
  })
})

describe('the 2-day reminder', () => {
  const remindersOf = async (user: TestUser) =>
    (await user.as.query(api.notifications.list)).items.filter((n) => n.kind === 'contributionReminder')

  test("the job waits for the payout deadline's clock time, 2 days before", async () => {
    const { t } = await demoGroup()
    const [job] = await t.run(async (ctx) => ctx.db.query('scheduledJob').collect())
    expect(job.runAt).toBe(REMINDER)
  })

  test('goes to members still Unpaid only, at that moment and not before, and once', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)

    vi.setSystemTime(REMINDER - 1)
    await t.mutation(internal.events.runJob, {})
    expect(await remindersOf(ava)).toEqual([])

    vi.setSystemTime(REMINDER + 3_000)
    await t.mutation(internal.events.runJob, {})
    await t.mutation(internal.events.safetyCheck, {})
    // Recorded at its due time, even though it ran 3 seconds late.
    expect(await remindersOf(ava)).toMatchObject([
      { at: REMINDER, params: { group: 'Demo Group', groupId, amountCents: 5_000, dueAt: DUE } },
    ])
    expect(await remindersOf(ben)).toEqual([])
  })

  test('no reminder for later rounds yet, since their contributions are not open', async () => {
    const { t, ava } = await demoGroup()
    vi.setSystemTime(START + 30 * DAY_MS)
    await t.mutation(internal.events.safetyCheck, {})
    expect(await remindersOf(ava)).toHaveLength(1)
  })

  test('reminders, automatic cancellations and room openings run in date order', async () => {
    const { t, ava, ben } = await demoGroup()
    await ben.as.mutation(api.groups.createWithWallet, {
      details: { name: 'Waiting', contributionCents: 1_000, frequency: 'weekly', memberCount: 3 },
    })
    const { cancelsAt } = (await readAll(t)).groups.find((g) => g.name === 'Waiting')!
    await runDue(t, START + 15 * DAY_MS)
    const { items } = await ben.as.query(api.notifications.list)
    expect(items.map((n) => [n.kind, n.at])).toEqual([
      ['groupCancelled', cancelsAt],
      ['payoutAnnounced', DUE + 7 * DAY_MS],
      ['roomOpened', DUE + 7 * DAY_MS - ROOM_MS],
      ['contributionReminder', REMINDER + 7 * DAY_MS],
      ['payoutAnnounced', DUE],
      ['roomOpened', DUE - ROOM_MS],
      ['contributionReminder', REMINDER],
    ])
    expect(await remindersOf(ava)).toHaveLength(2)
    await expectWalletsAddUp(t)
  })
})
