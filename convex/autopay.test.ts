// SR1 (Autopay), from the SRS Testing criteria, with build checks 2 and 5:
// the source as chosen, the card for the full contribution when the wallet is
// too low, Missed when the source can't pay, one charge per contribution, and
// the earlier-started group first. Every test also ends with each wallet equal
// to the sum of its money entries (testHelpers.setup.ts).
import { ConvexError } from 'convex/values'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import {
  addUser,
  contributionOf,
  createByWallet,
  drain,
  joinByWallet,
  newTest,
  openContribution,
  pageOf,
  payFromWallet,
  readAll,
  rigDraws,
  runDue,
  startGroupOf,
  walletOf,
  type T,
  type TestUser,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

// Wednesday Dec 16, 2026, 3:00 PM Mountain. A weekly group started that day is
// due Wednesday Dec 23 at 11:45 AM Mountain.
const START = Date.parse('2026-12-16T22:00:00Z')
const DUE = Date.parse('2026-12-23T18:45:00Z')
const MINUTE = 60_000
const $50 = 5_000

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

type Source = 'wallet' | 'card' | 'walletThenCard'

/** A saved card at Stripe, as paying with "save this card" leaves it. */
async function giveCard(t: T, user: TestUser, last4 = '0077') {
  return await t.run(async (ctx) => {
    await ctx.db.patch('users', user.userId, { stripeCustomerId: `cus_${user.name}` })
    return await ctx.db.insert('savedCards', {
      userId: user.userId,
      stripePaymentMethodId: `pm_${user.name}_${last4}`,
      brand: 'visa',
      last4,
    })
  })
}

const setAutopay = (user: TestUser, groupId: Id<'groups'>, source: Source, cardId?: Id<'savedCards'>) =>
  user.as.mutation(api.autopay.set, { groupId, on: true, source, cardId })

/** Ava and Ben in an Active Demo Group. Ava's wallet is what's left after her security deposit. */
async function demoGroup(avaWalletAfterDeposit: number) {
  const t = newTest()
  const ava = await addUser(t, 'Ava', avaWalletAfterDeposit + $50)
  const ben = await addUser(t, 'Ben', 50_000)
  const groupId = await startGroupOf(ava, [ben])
  return { t, ava, ben, groupId }
}

async function contributionRow(t: T, user: TestUser, groupId: Id<'groups'>) {
  return (await readAll(t)).contributions.find((c) => c.userId === user.userId && c.groupId === groupId)!
}

const autopayCharges = () => [...stripeState.payments.values()].filter((p) => p.off_session)

async function expectRefused(call: Promise<unknown>, code: string) {
  await expect(call).rejects.toThrow(ConvexError)
  await call.catch((error: ConvexError<{ code: string }>) => expect(error.data.code).toBe(code))
}

describe('source: as chosen', () => {
  test('wallet: Paid from the wallet at the payout deadline, labelled autopay', async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    await setAutopay(ava, groupId, 'wallet')
    await payFromWallet(ben, groupId)
    rigDraws([1, 2]) // Ben receives the pot.
    await runDue(t, DUE)

    expect(await contributionRow(t, ava, groupId)).toMatchObject({
      status: 'paid',
      source: 'wallet',
      autopay: true,
      paidAt: DUE,
    })
    expect(await walletOf(t, ava)).toBe(15_000)
    expect(stripeState.autopayCalls).toBe(0)
    // Group ledger: "Contribution · Round 1 · autopay", before the pot.
    expect((await pageOf(ben, groupId)).ledger.slice(0, 3)).toMatchObject([
      { kind: 'pot', amountCents: 10_000 },
      { kind: 'contribution', name: 'Ava', amountCents: $50, at: DUE, round: 1, autopay: true },
      { kind: 'contribution', name: 'Ben', round: 1, autopay: false },
    ])
    // Transaction history: "Contribution · autopay", with the real source.
    expect((await ava.as.query(api.transactions.listMine))[0]).toMatchObject({
      kind: 'contribution',
      autopay: true,
      source: 'wallet',
      incoming: false,
      amountCents: $50,
      groupName: 'Demo Group',
    })
  })

  test('saved card: charged off-session for the contribution; the wallet is unchanged', async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    const cardId = await giveCard(t, ava)
    await setAutopay(ava, groupId, 'card', cardId)
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)

    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'paid', source: 'card', autopay: true })
    expect(await walletOf(t, ava)).toBe(20_000)
    expect(autopayCharges()).toMatchObject([
      { amount: $50, customer: 'cus_Ava', status: 'succeeded', payment_method: { id: 'pm_Ava_0077' } },
    ])
    const { cardPayments } = await readAll(t)
    expect(cardPayments).toMatchObject([
      { userId: ava.userId, purpose: 'contribution', autopay: true, status: 'succeeded', outcome: 'paid', amountCents: $50 },
    ])
    expect((await ava.as.query(api.transactions.listMine))[0]).toMatchObject({ kind: 'contribution', autopay: true, source: 'card' })

    // Stripe's webhook for the charge changes nothing.
    const before = await readAll(t)
    expect(await deliver(t, autopayCharges()[0].id)).toBe(200)
    expect({ ...(await readAll(t)), stripeEvents: [] }).toEqual({ ...before, stripeEvents: [] })
  })

  test('wallet, then saved card, with the wallet enough: the wallet pays and the card is not charged', async () => {
    const { t, ava, ben, groupId } = await demoGroup($50)
    await setAutopay(ava, groupId, 'walletThenCard', await giveCard(t, ava))
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'paid', source: 'wallet', autopay: true })
    expect(await walletOf(t, ava)).toBe(0)
    expect(stripeState.autopayCalls).toBe(0)
  })
})

describe('both, wallet too low', () => {
  test('the saved card pays the full contribution, and the wallet is unchanged', async () => {
    const { t, ava, ben, groupId } = await demoGroup($50 - 1)
    await setAutopay(ava, groupId, 'walletThenCard', await giveCard(t, ava))
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'paid', source: 'card', autopay: true })
    expect(autopayCharges()).toMatchObject([{ amount: $50, status: 'succeeded' }])
    expect(await walletOf(t, ava)).toBe($50 - 1)
  })
})

describe("source can't pay: Missed", () => {
  test('wallet too low: Missed and covered by the security deposit; the saved card is not used', async () => {
    const { t, ava, ben, groupId } = await demoGroup($50 - 1)
    await setAutopay(ava, groupId, 'wallet')
    await giveCard(t, ava)
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'missed', coveredByDeposit: true })
    expect(await walletOf(t, ava)).toBe($50 - 1)
    expect(stripeState.autopayCalls).toBe(0)
  })

  test('a failed card (0341): Missed, with the failed charge recorded and nothing taken from the wallet', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { t, ava, ben, groupId } = await demoGroup($50 - 1)
    await setAutopay(ava, groupId, 'walletThenCard', await giveCard(t, ava, '0341'))
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'missed', coveredByDeposit: true })
    expect(await walletOf(t, ava)).toBe($50 - 1)
    const { cardPayments, entries } = await readAll(t)
    expect(cardPayments).toMatchObject([{ userId: ava.userId, autopay: true, status: 'failed' }])
    expect(cardPayments[0].stripePaymentIntentId).toBe(autopayCharges()[0].id)
    expect(entries.filter((e) => e.fromKind === 'card')).toEqual([])
  })

  test('a failed card leaves the contribution Missed even if the wallet rises before the mutation', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { t, ava, ben, groupId } = await demoGroup(0)
    await setAutopay(ava, groupId, 'walletThenCard', await giveCard(t, ava, '0341'))
    await payFromWallet(ben, groupId)
    // Ava's wallet rises while the card is being charged.
    stripeState.duringAutopay = () => changeWallet(t, ava, +$50)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'missed' })
    expect(await walletOf(t, ava)).toBe($50)
  })
})

/** Money into or out of a wallet from outside MoneyPot's rules, written as a money entry so it adds up. */
async function changeWallet(t: T, user: TestUser, cents: number) {
  await t.run(async (ctx) => {
    const wallet = (await ctx.db
      .query('wallets')
      .withIndex('by_user', (q) => q.eq('userId', user.userId))
      .unique())!
    await ctx.db.patch('wallets', wallet._id, { balanceCents: wallet.balanceCents + cents })
    await ctx.db.insert('moneyEntries', {
      kind: cents < 0 ? 'withdrawal' : 'withdrawalReturned',
      amountCents: Math.abs(cents),
      at: Date.now(),
      ...(cents < 0
        ? { fromKind: 'wallet', fromUserId: user.userId, toKind: 'bank' }
        : { fromKind: 'bank', toKind: 'wallet', toUserId: user.userId }),
    })
  })
}

describe('charges: once per contribution', () => {
  test("Stripe can't be reached during card autopay: nothing changes, then a later try charges once", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    await setAutopay(ava, groupId, 'card', await giveCard(t, ava))
    // Ben hasn't paid either. He isn't marked Missed while the payout deadline waits.
    const before = await readAll(t)
    stripeState.autopayAnswer = 'noAnswer'
    await runDue(t, DUE)
    vi.setSystemTime(DUE + MINUTE)
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    const waiting = await readAll(t)
    expect(waiting.contributions).toEqual(before.contributions)
    expect(waiting.entries).toEqual(before.entries)
    expect(waiting.rounds.every((r) => r.processedAt === undefined)).toBe(true)
    expect(stripeState.autopayCalls).toBe(2)
    expect(autopayCharges()).toEqual([])

    // The charge is made at Stripe, but its answer is lost.
    stripeState.autopayAnswer = 'lostAnswer'
    vi.setSystemTime(DUE + 2 * MINUTE)
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    expect((await contributionRow(t, ava, groupId)).status).toBe('unpaid')

    // Stripe answers again: the same key gets the same charge back.
    stripeState.autopayAnswer = 'ok'
    rigDraws([1, 2])
    vi.setSystemTime(DUE + 3 * MINUTE)
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    expect(autopayCharges()).toHaveLength(1)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'paid', source: 'card', paidAt: DUE })
    expect(await contributionRow(t, ben, groupId)).toMatchObject({ status: 'missed' })
    expect((await readAll(t)).cardPayments).toHaveLength(1)
    expect((await pageOf(ava, groupId)).lastPayout).toMatchObject({ round: 1, at: DUE })
  })

  test('build check 5: a member with card autopay who already paid by card is charged only once', async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    await setAutopay(ava, groupId, 'card', await giveCard(t, ava))
    await payFromWallet(ben, groupId)
    const { paymentIntentId } = await openContribution(t, ava, groupId)
    payByCard(paymentIntentId)
    expect(await deliver(t, paymentIntentId)).toBe(200)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(stripeState.autopayCalls).toBe(0)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'paid', source: 'card' })
    expect((await contributionRow(t, ava, groupId)).autopay).toBeUndefined()
  })

  test("build check 5: a card that succeeded just before the deadline, webhook not yet in, isn't charged again", async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    await setAutopay(ava, groupId, 'card', await giveCard(t, ava))
    await payFromWallet(ben, groupId)
    vi.setSystemTime(DUE - 1_000)
    const { paymentIntentId } = await openContribution(t, ava, groupId)
    payByCard(paymentIntentId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(stripeState.autopayCalls).toBe(0)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'paid', source: 'card' })
    expect([...stripeState.payments.values()].filter((p) => p.status === 'succeeded')).toHaveLength(1)
  })
})

describe('wallet covers one of two groups', () => {
  // Ava's wallet covers one $50 contribution after both security deposits.
  // "Second" is created after "First" but starts earlier.
  async function twoGroups(startSecondFirst: boolean) {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 3 * $50)
    const ben = await addUser(t, 'Ben', 50_000)
    const first = await createByWallet(ava, { name: 'First', memberCount: 2 })
    vi.setSystemTime(START + MINUTE)
    const second = await createByWallet(ava, { name: 'Second', memberCount: 2 })
    vi.setSystemTime(START + 2 * MINUTE)
    // Joining the second member starts each group.
    await joinByWallet(ben, startSecondFirst ? second : first)
    if (startSecondFirst) vi.setSystemTime(START + 3 * MINUTE)
    await joinByWallet(ben, startSecondFirst ? first : second)
    for (const { groupId } of [first, second]) await payFromWallet(ben, groupId)
    return { t, ava, ben, first: first.groupId, second: second.groupId }
  }

  test('the group that started earlier is paid first; the other is Missed', async () => {
    const { t, ava, first, second } = await twoGroups(true)
    for (const groupId of [first, second]) await setAutopay(ava, groupId, 'wallet')
    rigDraws([1, 2], [1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, second)).toMatchObject({ status: 'paid', source: 'wallet', autopay: true })
    expect(await contributionRow(t, ava, first)).toMatchObject({ status: 'missed', coveredByDeposit: true })
    expect(await walletOf(t, ava)).toBe(0)
  })

  test('started at the same moment: the group created earlier is paid first', async () => {
    const { t, ava, first, second } = await twoGroups(false)
    for (const groupId of [first, second]) await setAutopay(ava, groupId, 'wallet')
    rigDraws([1, 2], [1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, first)).toMatchObject({ status: 'paid' })
    expect(await contributionRow(t, ava, second)).toMatchObject({ status: 'missed' })
  })

  test('with "wallet, then saved card", the skipped group uses the saved card', async () => {
    const { t, ava, first, second } = await twoGroups(true)
    const cardId = await giveCard(t, ava)
    for (const groupId of [first, second]) await setAutopay(ava, groupId, 'walletThenCard', cardId)
    rigDraws([1, 2], [1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, second)).toMatchObject({ status: 'paid', source: 'wallet' })
    expect(await contributionRow(t, ava, first)).toMatchObject({ status: 'paid', source: 'card' })
    expect(autopayCharges()).toHaveLength(1)
    expect(await walletOf(t, ava)).toBe(0)
  })
})

describe('build check 2: the wallet drops between the action and the mutation', () => {
  test('the wallet-autopay contribution is Missed, and the card is not charged instead', async () => {
    const { t, ava, ben, groupId } = await demoGroup($50)
    await setAutopay(ava, groupId, 'walletThenCard', await giveCard(t, ava))
    // Ben's card autopay is what makes the payout deadline call Stripe first.
    await setAutopay(ben, groupId, 'card', await giveCard(t, ben))
    stripeState.duringAutopay = () => changeWallet(t, ava, -1)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'missed', coveredByDeposit: true })
    expect(await contributionRow(t, ben, groupId)).toMatchObject({ status: 'paid', source: 'card' })
    expect(autopayCharges()).toMatchObject([{ customer: 'cus_Ben' }])
    expect(await walletOf(t, ava)).toBe($50 - 1)
  })
})

describe('settings', () => {
  test('on, changed and off before the payout deadline; off means no autopay', async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    const cardId = await giveCard(t, ava)
    expect((await pageOf(ava, groupId)).myAutopay).toEqual({ on: false, source: null, cardId: null })
    await setAutopay(ava, groupId, 'walletThenCard', cardId)
    expect((await pageOf(ava, groupId)).myAutopay).toEqual({ on: true, source: 'walletThenCard', cardId })
    await setAutopay(ava, groupId, 'wallet')
    await ava.as.mutation(api.autopay.set, { groupId, on: false })
    expect((await pageOf(ava, groupId)).myAutopay).toMatchObject({ on: false })
    vi.setSystemTime(DUE - 1_000)
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(await contributionRow(t, ava, groupId)).toMatchObject({ status: 'missed' })
  })

  test('only the member sees their own setting and saved cards', async () => {
    const { t, ava, ben, groupId } = await demoGroup(0)
    const cardId = await giveCard(t, ava)
    await setAutopay(ava, groupId, 'card', cardId)
    expect((await pageOf(ava, groupId)).savedCards).toEqual([{ id: cardId, brand: 'visa', last4: '0077' }])
    expect((await pageOf(ben, groupId)).savedCards).toEqual([])
    expect((await pageOf(ben, groupId)).myAutopay).toEqual({ on: false, source: null, cardId: null })
  })

  test('a card source without a card chosen uses the only saved card, or the newest', async () => {
    const { t, ava, groupId } = await demoGroup(0)
    const older = await giveCard(t, ava)
    await setAutopay(ava, groupId, 'card')
    expect((await pageOf(ava, groupId)).myAutopay.cardId).toBe(older)
    const newer = await giveCard(t, ava, '4242')
    await setAutopay(ava, groupId, 'walletThenCard')
    expect((await pageOf(ava, groupId)).myAutopay.cardId).toBe(older)
    await setAutopay(ava, groupId, 'card', newer)
    expect((await pageOf(ava, groupId)).myAutopay.cardId).toBe(newer)
  })

  test('the setting carries over to the next round', async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    await setAutopay(ava, groupId, 'wallet')
    await payFromWallet(ben, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    await payFromWallet(ben, groupId)
    await runDue(t, DUE + 7 * 86_400_000)
    const mine = (await pageOf(ava, groupId)).myContributions
    expect(mine).toMatchObject([
      { round: 1, status: 'paid' },
      { round: 2, status: 'paid' },
    ])
  })

  test('refused: not a member, not Active, at the payout deadline, no saved card, someone else\'s card', async () => {
    const { t, ava, ben, groupId } = await demoGroup(0)
    const cara = await addUser(t, 'Cara', 50_000)
    await expectRefused(setAutopay(cara, groupId, 'wallet'), 'NOT_MEMBER')
    const joining = await createByWallet(cara, { name: 'Joining' })
    await expectRefused(setAutopay(cara, joining.groupId, 'wallet'), 'GROUP_NOT_ACTIVE')
    await expectRefused(setAutopay(ava, groupId, 'card'), 'NO_SAVED_CARD')
    await expectRefused(setAutopay(ava, groupId, 'walletThenCard'), 'NO_SAVED_CARD')
    const bensCard = await giveCard(t, ben)
    await expectRefused(setAutopay(ava, groupId, 'card', bensCard), 'NO_SAVED_CARD')
    vi.setSystemTime(DUE)
    await expectRefused(setAutopay(ava, groupId, 'wallet'), 'DEADLINE_PASSED')
    await expectRefused(ava.as.mutation(api.autopay.set, { groupId, on: false }), 'DEADLINE_PASSED')
    expect((await pageOf(ava, groupId)).myAutopay.on).toBe(false)
    // Still Unpaid: the payout deadline hasn't been processed in this test.
    expect((await contributionOf(ava, groupId)).status).toBe('unpaid')
  })

  test('a Frozen member can still use autopay', async () => {
    const { t, ava, ben, groupId } = await demoGroup(20_000)
    await t.run(async (ctx) => {
      const round = (await ctx.db.query('rounds').first())!
      const contribution = (await ctx.db.query('contributions').first())!
      await ctx.db.insert('debts', {
        debtorId: ava.userId,
        creditorId: ben.userId,
        groupId,
        roundId: round._id,
        contributionId: contribution._id,
        amountCents: 1,
        recordedAt: START,
      })
    })
    await setAutopay(ava, groupId, 'wallet')
    expect((await pageOf(ava, groupId)).myAutopay.on).toBe(true)
  })
})
