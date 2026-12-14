// MH7 (Debt Recovery): the Testing criteria in SRS Section 4. Withdraw while
// Frozen is tested with MH6 (Withdrawals).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { charged, deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import { DAY_MS } from './lib/time'
import {
  addUser,
  createByWallet,
  details,
  drain,
  enterCode,
  joinByWallet,
  newTest,
  openContribution,
  openJoin,
  pageOf,
  payFromWallet,
  paymentIntentOf,
  readAll,
  rigDraws,
  runDue,
  startGroupOf,
  walletOf,
  type T,
  type TestUser,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

const START = Date.parse('2026-12-16T22:00:00Z')
const DUE = Date.parse('2026-12-23T18:45:00Z')
const WEEK = 7 * DAY_MS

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

const isFrozen = async (user: TestUser) => (await user.as.query(api.users.me))!.isFrozen
const debtsOf = (user: TestUser) => user.as.query(api.debts.listMine)
const contributionsOf = async (user: TestUser, groupId: Id<'groups'>) =>
  (await pageOf(user, groupId)).myContributions.map((c) => [c.round, c.status, c.coveredByDeposit])
const historyOf = async (user: TestUser) =>
  (await user.as.query(api.transactions.listMine)).map((e) => [
    e.kind,
    (e.incoming ? 1 : -1) * e.amountCents,
    e.source,
    e.groupName,
  ])

async function threeMembers(avaCents = 50_000) {
  const t = newTest()
  const ava = await addUser(t, 'Ava', avaCents)
  const ben = await addUser(t, 'Ben', 50_000)
  const casey = await addUser(t, 'Casey', 50_000)
  return { t, ava, ben, casey }
}

/**
 * Ava is Frozen: she missed rounds 1 and 2 of a $50 group. Casey received the
 * round 1 pot and Ben round 2's, so she owes Ben $50. Round 3 is open, and only
 * she hasn't received the pot.
 */
async function avaOwesBen(avaCents?: number) {
  const users = await threeMembers(avaCents)
  const { t, ava, ben, casey } = users
  const groupId = await startGroupOf(ava, [ben, casey])
  rigDraws([2, 3], [1, 2])
  for (const at of [DUE, DUE + WEEK]) {
    for (const user of [ben, casey]) await payFromWallet(user, groupId)
    await runDue(t, at)
  }
  const [debt] = await debtsOf(ava)
  return { ...users, groupId, debtId: debt.id }
}

async function openDebt(t: T, user: TestUser, debtId: Id<'debts'>) {
  const { cardPaymentId } = await user.as.action(api.paymentsActions.openDebt, { debtId })
  return { cardPaymentId, paymentIntentId: await paymentIntentOf(t, cardPaymentId) }
}

describe('a Missed contribution', () => {
  test('with an Unused security deposit: covered ("Missed — covered"), security deposit Used, no debt', async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben, casey])
    for (const user of [ben, casey]) await payFromWallet(user, groupId)
    rigDraws([2, 3])
    await runDue(t, DUE)

    expect(await contributionsOf(ava, groupId)).toEqual([
      [1, 'missed', true],
      [2, 'unpaid', false],
    ])
    const page = await pageOf(ava, groupId)
    expect(page.myDeposit!.state).toBe('used')
    expect(page.ledger[1]).toMatchObject({ kind: 'contributionFromDeposit', name: 'Ava', amountCents: 5_000, paidOut: false })
    const { debts, deposits, contributions, rounds } = await readAll(t)
    expect(debts).toEqual([])
    expect(await isFrozen(ava)).toBe(false)
    const missed = contributions.find((c) => c.userId === ava.userId)!
    expect(deposits.find((d) => d.userId === ava.userId)!.usedForContributionId).toBe(missed._id)
    expect(rounds[0].potCents).toBe(15_000)
  })

  test("with a Used security deposit: a debt equal to the contribution, owed to that round's recipient; Frozen", async () => {
    const { t, ava, ben, casey, groupId, debtId } = await avaOwesBen()
    expect(await contributionsOf(ava, groupId)).toEqual([
      [1, 'missed', true],
      [2, 'missed', false],
      [3, 'unpaid', false],
    ])
    const { debts, rounds } = await readAll(t)
    expect(debts).toMatchObject([
      { debtorId: ava.userId, creditorId: ben.userId, groupId, roundId: rounds[1]._id, amountCents: 5_000, recordedAt: DUE + WEEK },
    ])
    expect(await debtsOf(ava)).toEqual([
      { id: debtId, creditorName: 'Ben', groupName: 'Demo Group', owedCents: 5_000, at: DUE + WEEK },
    ])
    expect([await isFrozen(ava), await isFrozen(ben), await isFrozen(casey)]).toEqual([true, false, false])
    // The pot was smaller by the contribution nothing covered.
    expect(rounds[1].potCents).toBe(10_000)
  })

  test("the recipient's own: no security deposit used, no debt, and the pot smaller by that contribution", async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben, casey])
    for (const user of [ben, casey]) await payFromWallet(user, groupId)
    rigDraws([0, 3])
    await runDue(t, DUE)
    expect(await contributionsOf(ava, groupId)).toEqual([
      [1, 'missed', false],
      [2, 'unpaid', false],
    ])
    const { debts, deposits, rounds } = await readAll(t)
    expect(debts).toEqual([])
    expect(deposits.map((d) => d.state)).toEqual(['unused', 'unused', 'unused'])
    expect(rounds[0].potCents).toBe(10_000)
    expect(await walletOf(t, ava)).toBe(45_000 + 10_000)

    // Her Unused security deposit comes back when the group completes.
    for (const at of [DUE + WEEK, DUE + 2 * WEEK]) {
      for (const user of [ava, ben, casey]) await payFromWallet(user, groupId)
      await runDue(t, at)
    }
    expect((await pageOf(ava, groupId)).myDeposit!.state).toBe('returned')
  })
})

describe('while Frozen', () => {
  test('Create group and Join group are refused, by wallet and by card, with no charge', async () => {
    const { t, ava, ben } = await avaOwesBen()
    const other = await createByWallet(ben, { name: 'Other' })
    const { groupId } = other
    const before = await walletOf(t, ava)
    await expect(ava.as.mutation(api.groups.createWithWallet, { details: details() })).rejects.toThrow('ACCOUNT_FROZEN')
    await expect(ava.as.action(api.paymentsActions.openCreate, { details: details() })).rejects.toThrow('ACCOUNT_FROZEN')
    await expect(enterCode(ava, other.code)).rejects.toThrow('ACCOUNT_FROZEN')
    // An invite from before she was Frozen can't be accepted, but can be declined.
    await t.run(async (ctx) => ctx.db.insert('pendingInvites', { userId: ava.userId, groupId, enteredAt: START }))
    await expect(ava.as.mutation(api.invites.acceptWithWallet, { groupId })).rejects.toThrow('ACCOUNT_FROZEN')
    await expect(ava.as.action(api.paymentsActions.openJoin, { groupId })).rejects.toThrow('ACCOUNT_FROZEN')
    await ava.as.mutation(api.invites.decline, { groupId })
    expect(await walletOf(t, ava)).toBe(before)
    expect(stripeState.payments.size).toBe(0)
  })

  test.each(['card', 'wallet'])('contributions can still be paid, by %s', async (source) => {
    const { t, ava, groupId } = await avaOwesBen()
    if (source === 'wallet') await payFromWallet(ava, groupId)
    else {
      const { paymentIntentId } = await openContribution(t, ava, groupId)
      payByCard(paymentIntentId)
      await deliver(t, paymentIntentId)
    }
    expect((await contributionsOf(ava, groupId))[2]).toEqual([3, 'paid', false])
    expect(await isFrozen(ava)).toBe(true)
  })

  test('a Frozen organizer can still close joining and cancel', async () => {
    const { t, ava, ben, casey } = await threeMembers()
    // Both groups wait for members while Ava becomes Frozen in another one.
    const groupId = await startGroupOf(ava, [ben, casey])
    vi.setSystemTime(START + 2 * DAY_MS)
    const closing = await createByWallet(ava, { name: 'Closing' })
    const cancelling = await createByWallet(ava, { name: 'Cancelling' })
    await joinByWallet(ben, closing)
    rigDraws([2, 3], [1, 2])
    await runDue(t, DUE + WEEK)
    expect(await isFrozen(ava)).toBe(true)
    await ava.as.mutation(api.groups.closeJoining, { groupId: closing.groupId })
    await ava.as.mutation(api.groups.cancel, { groupId: cancelling.groupId })
    expect((await readAll(t)).groups.map((g) => [g._id === groupId, g.status])).toEqual([
      [true, 'active'],
      [false, 'active'],
      [false, 'cancelled'],
    ])
  })

  test('a card security deposit that succeeds while Frozen goes to the wallet, with no group created or joined', async () => {
    const { t, ava, ben, casey } = await threeMembers()
    await startGroupOf(ava, [ben, casey])
    const other = await createByWallet(ben, { name: 'Other' })
    // Both card forms open before she's Frozen.
    const join = await openJoin(t, ava, other)
    const { cardPaymentId } = await ava.as.action(api.paymentsActions.openCreate, { details: details({ name: 'New' }) })
    rigDraws([2, 3], [1, 2])
    await runDue(t, DUE + WEEK)
    expect(await isFrozen(ava)).toBe(true)
    const before = await walletOf(t, ava)
    for (const id of [join.paymentIntentId, await paymentIntentOf(t, cardPaymentId)]) {
      payByCard(id)
      await deliver(t, id)
    }
    expect(await walletOf(t, ava)).toBe(before + 10_000)
    const { groups, memberships } = await readAll(t)
    expect(groups.map((g) => g.name)).toEqual(['Demo Group', 'Other'])
    expect(memberships.filter((m) => m.groupId === other.groupId).map((m) => m.userId)).toEqual([ben.userId])
  })

  test('no one else can see it, and only the debtor can see or repay the debt', async () => {
    const { t, ava, ben, casey, groupId, debtId } = await avaOwesBen()
    for (const user of [ben, casey]) {
      expect(JSON.stringify(await pageOf(user, groupId)).toLowerCase()).not.toContain('frozen')
      expect(await debtsOf(user)).toEqual([])
      expect(await user.as.query(api.debts.toRepay, { debtId })).toBeNull()
      await expect(user.as.action(api.paymentsActions.repayDebtFromWallet, { debtId })).rejects.toThrow('DEBT_NOT_FOUND')
      await expect(user.as.action(api.paymentsActions.openDebt, { debtId })).rejects.toThrow('DEBT_NOT_FOUND')
    }
    expect(await t.query(api.debts.toRepay, { debtId })).toBeNull()
    await expect(t.action(api.paymentsActions.repayDebtFromWallet, { debtId })).rejects.toThrow('NOT_SIGNED_IN')
    expect(await isFrozen(ava)).toBe(true)
  })
})

describe('repaying a debt in full', () => {
  test("by card: the creditor's wallet rises by the full debt, once, and Frozen clears", async () => {
    const { t, ava, ben, groupId, debtId } = await avaOwesBen()
    const [avaBefore, benBefore] = [await walletOf(t, ava), await walletOf(t, ben)]
    const { cardPaymentId, paymentIntentId } = await openDebt(t, ava, debtId)
    expect(stripeState.payments.get(paymentIntentId)).toMatchObject({ amount: 5_000, allowed_payment_method_types: ['card'] })
    expect(await isFrozen(ava)).toBe(true)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)
    await deliver(t, paymentIntentId, { eventId: 'evt_again' })

    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toEqual({
      status: 'succeeded',
      outcome: 'repaid',
      groupId,
      amountCents: 5_000,
    })
    expect(await walletOf(t, ben)).toBe(benBefore + 5_000)
    expect(await walletOf(t, ava)).toBe(avaBefore)
    expect(await isFrozen(ava)).toBe(false)
    expect(await debtsOf(ava)).toEqual([])
    expect(await ava.as.query(api.debts.toRepay, { debtId })).toMatchObject({ owedCents: 0 })
    // The group ledger names both members, and the group balance doesn't change.
    const page = await pageOf(ben, groupId)
    expect(page.ledger[0]).toMatchObject({ kind: 'debtRepayment', name: 'Ava', toName: 'Ben', amountCents: 5_000, round: null })
    expect(page.balanceCents).toBe(0)
    expect((await historyOf(ava))[0]).toEqual(['debtRepayment', -5_000, 'card', 'Demo Group'])
    expect((await historyOf(ben))[0]).toEqual(['debtRepayment', 5_000, 'wallet', 'Demo Group'])
    // The contribution itself stays Missed.
    expect((await contributionsOf(ava, groupId))[1]).toEqual([2, 'missed', false])
  })

  test('from the wallet: the same, and an open card form is cancelled first', async () => {
    const { t, ava, ben, debtId } = await avaOwesBen()
    const [avaBefore, benBefore] = [await walletOf(t, ava), await walletOf(t, ben)]
    const { paymentIntentId } = await openDebt(t, ava, debtId)
    await expect(ava.as.mutation(internal.debts.repayFromWallet, { debtId })).rejects.toThrow('CARD_PAYMENT_OPEN')
    await ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId })
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(await walletOf(t, ava)).toBe(avaBefore - 5_000)
    expect(await walletOf(t, ben)).toBe(benBefore + 5_000)
    expect(await isFrozen(ava)).toBe(false)
    await expect(ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId })).rejects.toThrow('DEBT_REPAID')
    await expect(ava.as.action(api.paymentsActions.openDebt, { debtId })).rejects.toThrow('DEBT_REPAID')
  })

  test('the card succeeds just before the wallet repays: only the card is used', async () => {
    const { t, ava, ben, debtId } = await avaOwesBen()
    const [avaBefore, benBefore] = [await walletOf(t, ava), await walletOf(t, ben)]
    const { paymentIntentId } = await openDebt(t, ava, debtId)
    payByCard(paymentIntentId)
    await expect(ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId })).rejects.toThrow('DEBT_REPAID')
    expect(await walletOf(t, ava)).toBe(avaBefore)
    expect(await walletOf(t, ben)).toBe(benBefore + 5_000)
    expect(charged()).toHaveLength(1)
  })

  test('a wallet below the debt: refused, and nothing changes', async () => {
    // $50 pays the security deposit, which leaves $0.
    const { t, ava, debtId } = await avaOwesBen(5_000)
    await expect(ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId })).rejects.toThrow('WALLET_TOO_LOW')
    expect(await walletOf(t, ava)).toBe(0)
    expect(await isFrozen(ava)).toBe(true)
  })
})

/**
 * "Big" ($50, 4 members): Ava misses rounds 1 to 3. Her security deposit covers
 * round 1, then she owes Casey $50 and Dana $50. "Small" ($20, 3 members) falls
 * due a day after Big each week: Ava pays every round, and its $60 pot in round
 * 3 is hers. This stops just before it.
 */
async function twoDebtsAndAPot() {
  const t = newTest()
  const users: TestUser[] = []
  for (const name of ['Ava', 'Ben', 'Casey', 'Dana', 'Eve', 'Fay']) users.push(await addUser(t, name, 50_000))
  const [ava, ben, casey, dana, eve, fay] = users
  const big = await startGroupOf(ava, [ben, casey, dana], { name: 'Big' })
  vi.setSystemTime(START + DAY_MS)
  const small = await startGroupOf(ava, [eve, fay], { name: 'Small', contributionCents: 2_000 })
  // Big: Ben, Casey, Dana. Small: Eve, Fay, then only Ava is left.
  rigDraws([1, 4], [1, 3], [1, 3], [1, 2], [1, 2])
  for (const week of [0, 1, 2]) {
    for (const user of [ben, casey, dana]) await payFromWallet(user, big)
    for (const user of [ava, eve, fay]) await payFromWallet(user, small)
    await runDue(t, DUE + week * WEEK)
    if (week < 2) await runDue(t, DUE + week * WEEK + DAY_MS)
  }
  return { t, ava, ben, casey, dana, eve, fay, big, small, potAt: DUE + 2 * WEEK + DAY_MS }
}

describe('several debts', () => {
  test('are listed oldest first, any can be chosen, and Frozen clears once the last one is repaid', async () => {
    const { t, ava, casey, dana } = await twoDebtsAndAPot()
    const debts = await debtsOf(ava)
    expect(debts.map((d) => [d.creditorName, d.groupName, d.owedCents, d.at])).toEqual([
      ['Casey', 'Big', 5_000, DUE + WEEK],
      ['Dana', 'Big', 5_000, DUE + 2 * WEEK],
    ])
    const [caseyBefore, danaBefore] = [await walletOf(t, casey), await walletOf(t, dana)]
    await ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId: debts[1].id })
    expect(await walletOf(t, dana)).toBe(danaBefore + 5_000)
    expect(await walletOf(t, casey)).toBe(caseyBefore)
    expect(await isFrozen(ava)).toBe(true)
    await ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId: debts[0].id })
    expect(await walletOf(t, casey)).toBe(caseyBefore + 5_000)
    expect(await isFrozen(ava)).toBe(false)
  })
})

describe("a Frozen recipient's pot", () => {
  test('repays their debt, the rest goes to their wallet, and Frozen clears', async () => {
    const { t, ava, ben, casey, groupId, debtId } = await avaOwesBen()
    for (const user of [ava, ben, casey]) await payFromWallet(user, groupId)
    const [avaBefore, benBefore] = [await walletOf(t, ava), await walletOf(t, ben)]
    await runDue(t, DUE + 2 * WEEK)
    expect(await walletOf(t, ava)).toBe(avaBefore + 15_000 - 5_000)
    // The final round returns Ben's security deposit too.
    expect(await walletOf(t, ben)).toBe(benBefore + 5_000 + 5_000)
    expect(await isFrozen(ava)).toBe(false)
    expect((await pageOf(ava, groupId)).myPot).toEqual({ potCents: 15_000, debtsRepaidCents: 5_000 })
    // The whole pot, then the repayment. The debt keeps its own time too.
    expect((await historyOf(ava)).slice(0, 2)).toEqual([
      ['debtRepayment', -5_000, 'wallet', 'Demo Group'],
      ['pot', 15_000, 'wallet', 'Demo Group'],
    ])
    const { debts, entries } = await readAll(t)
    expect(debts[0].recordedAt).toBe(DUE + WEEK)
    expect(entries.find((e) => e.debtId === debtId)).toMatchObject({ at: DUE + 2 * WEEK, amountCents: 5_000 })
  })

  test('runs out partway: oldest first, the last creditor receives part, and the rest stays owed', async () => {
    const { t, ava, casey, dana, eve, big, small, potAt } = await twoDebtsAndAPot()
    const before = { ava: await walletOf(t, ava), casey: await walletOf(t, casey), dana: await walletOf(t, dana) }
    await runDue(t, potAt)
    // A $60 pot: Casey's $50 in full, then $10 of Dana's $50.
    expect(await walletOf(t, casey)).toBe(before.casey + 5_000)
    expect(await walletOf(t, dana)).toBe(before.dana + 1_000)
    // Only her returned $20 security deposit reaches her wallet. It repays nothing.
    expect(await walletOf(t, ava)).toBe(before.ava + 2_000)
    const [debt, ...others] = await debtsOf(ava)
    expect(debt).toMatchObject({ creditorName: 'Dana', owedCents: 4_000 })
    expect(others).toEqual([])
    expect(await isFrozen(ava)).toBe(true)

    // Small's ledger shows the full pot and no debt. Big's shows the repayments.
    const smallLedger = (await pageOf(eve, small)).ledger
    expect(smallLedger.find((e) => e.kind === 'pot' && e.name === 'Ava')!.amountCents).toBe(6_000)
    expect(smallLedger.some((e) => e.kind === 'debtRepayment')).toBe(false)
    const repayments = (await pageOf(dana, big)).ledger.filter((e) => e.kind === 'debtRepayment')
    expect(repayments.map((e) => [e.name, e.toName, e.amountCents])).toEqual([
      ['Ava', 'Dana', 1_000],
      ['Ava', 'Casey', 5_000],
    ])
    expect((await pageOf(ava, small)).myPot).toEqual({ potCents: 6_000, debtsRepaidCents: 6_000 })

    // She repays what's left in full.
    const { paymentIntentId } = await openDebt(t, ava, debt.id)
    expect(stripeState.payments.get(paymentIntentId)!.amount).toBe(4_000)
    payByCard(paymentIntentId)
    await deliver(t, paymentIntentId)
    expect(await walletOf(t, dana)).toBe(before.dana + 5_000)
    expect(await isFrozen(ava)).toBe(false)
  })

  test('a debt in one group is repaid by a pot in another at the same payout deadline', async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const dana = await addUser(t, 'Dana', 50_000)
    // "Pot" started first, so it's handled first in each pass. The debt is
    // recorded in pass 1 of the later group, and still repaid in pass 2.
    const pot = await startGroupOf(ava, [dana], { name: 'Pot', frequency: 'biweekly' })
    vi.setSystemTime(START + 60_000)
    const big = await startGroupOf(ava, [ben, casey], { name: 'Big' })
    rigDraws([2, 3], [0, 2], [1, 2])
    for (const user of [ben, casey]) await payFromWallet(user, big)
    await runDue(t, DUE)
    for (const user of [ben, casey]) await payFromWallet(user, big)
    for (const user of [ava, dana]) await payFromWallet(user, pot)
    const [avaBefore, benBefore] = [await walletOf(t, ava), await walletOf(t, ben)]
    await runDue(t, DUE + WEEK)

    const { debts, entries, rounds } = await readAll(t)
    expect(rounds.filter((r) => r.processedAt === DUE + WEEK).map((r) => r.groupId).sort()).toEqual([pot, big].sort())
    expect(debts).toMatchObject([{ debtorId: ava.userId, creditorId: ben.userId, groupId: big, recordedAt: DUE + WEEK }])
    expect(entries.find((e) => e.kind === 'debtRepayment')).toMatchObject({ amountCents: 5_000, at: DUE + WEEK, groupId: big })
    // Ava: the $100 pot less $50. Ben: his own $100 pot plus $50.
    expect(await walletOf(t, ava)).toBe(avaBefore + 5_000)
    expect(await walletOf(t, ben)).toBe(benBefore + 10_000 + 5_000)
    expect(await isFrozen(ava)).toBe(false)
    expect((await pageOf(ava, big)).myContributions[1]).toMatchObject({ status: 'missed', coveredByDeposit: false })
  })
})

describe('a card repayment of a debt that a pot changes while the form is open', () => {
  test('not paid yet: cancelled at Stripe, with no charge', async () => {
    const { t, ava, potAt } = await twoDebtsAndAPot()
    const [, danaDebt] = await debtsOf(ava)
    const { cardPaymentId, paymentIntentId } = await openDebt(t, ava, danaDebt.id)
    await runDue(t, potAt)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ status: 'cancelled' })
    expect(charged()).toEqual([])
  })

  test("already paid: the whole amount goes to the payer's wallet, shown only in their own history", async () => {
    const { t, ava, dana, big, potAt } = await twoDebtsAndAPot()
    const [, danaDebt] = await debtsOf(ava)
    const { cardPaymentId, paymentIntentId } = await openDebt(t, ava, danaDebt.id)
    const [avaBefore, danaBefore] = [await walletOf(t, ava), await walletOf(t, dana)]
    // The card goes through just as MoneyPot cancels it.
    stripeState.beforeCancel = payByCard
    await runDue(t, potAt)
    await deliver(t, paymentIntentId)

    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ outcome: 'toWallet' })
    // $20 security deposit returned, and the card's $50.
    expect(await walletOf(t, ava)).toBe(avaBefore + 2_000 + 5_000)
    expect((await historyOf(ava)).slice(0, 2)).toEqual([
      ['refund', 5_000, 'wallet', null],
      ['debtRepayment', -5_000, 'card', null],
    ])
    // Dana got $10 from the pot and nothing from the card. $40 stays owed.
    expect(await walletOf(t, dana)).toBe(danaBefore + 1_000)
    expect(await debtsOf(ava)).toMatchObject([{ creditorName: 'Dana', owedCents: 4_000 }])
    expect((await historyOf(dana)).filter(([kind]) => kind === 'debtRepayment')).toEqual([['debtRepayment', 1_000, 'wallet', 'Big']])
    expect((await pageOf(dana, big)).ledger.filter((e) => e.kind === 'debtRepayment' || e.kind === 'refund')).toHaveLength(2)
  })

  test("Stripe can't cancel it the first time: the safety check tries again", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { t, ava, potAt } = await twoDebtsAndAPot()
    const [, danaDebt] = await debtsOf(ava)
    const { paymentIntentId } = await openDebt(t, ava, danaDebt.id)
    stripeState.beforeCancel = () => {
      throw new Error('Stripe is down')
    }
    await runDue(t, potAt)
    expect(log).toHaveBeenCalled()
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('requires_payment_method')
    stripeState.beforeCancel = undefined
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
  })
})
