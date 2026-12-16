// MH6 (Withdrawals): the Testing criteria in SRS Section 4, Withdraw while
// Frozen (MH7), two withdrawals at once, and a Stripe call with no clear answer.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { CONNECTED_ACCOUNT, resetStripe, stripeState } from './fakeStripe.setup'
import { DAY_MS } from './lib/time'
import {
  addUser,
  drain,
  expectWalletsAddUp,
  newTest,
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

const START = Date.parse('2026-12-16T22:00:00Z')
const DUE = Date.parse('2026-12-23T18:45:00Z')
const WEEK = 7 * DAY_MS
const MINUTE = 60_000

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

async function benWith(walletCents: number) {
  const t = newTest()
  const ben = await addUser(t, 'Ben', walletCents)
  return { t, ben }
}

/** Withdraws, then lets the scheduled send run. */
async function withdraw(t: T, user: TestUser, amountCents: number) {
  const transferId = await user.as.mutation(api.withdrawals.withdraw, { amountCents })
  await drain(t)
  return transferId
}

const statusOf = (user: TestUser, transferId: Id<'transfers'>) =>
  user.as.query(api.withdrawals.status, { transferId })

const historyOf = async (user: TestUser) =>
  (await user.as.query(api.transactions.listMine)).map((e) => [
    e.kind,
    (e.incoming ? 1 : -1) * e.amountCents,
    e.source,
    e.withdrawalStatus,
  ])

const transfersAtStripe = () => [...stripeState.transfers.values()]

/** The safety check, as the cron runs it every minute. */
const safetyCheck = (t: T) => t.mutation(internal.events.safetyCheck, {})

describe('amount', () => {
  test('$0.01: accepted and Complete, with the transfer ID as the confirmation ID', async () => {
    const { t, ben } = await benWith(15_000)
    const transferId = await withdraw(t, ben, 1)
    const [transfer] = transfersAtStripe()
    expect(transfer).toMatchObject({
      amount: 1,
      currency: 'usd',
      destination: CONNECTED_ACCOUNT,
      metadata: { userId: ben.userId, transferId },
    })
    expect(await statusOf(ben, transferId)).toEqual({
      status: 'complete',
      amountCents: 1,
      confirmationId: transfer.id,
      at: START,
      walletAfterCents: 14_999,
    })
    expect(await walletOf(t, ben)).toBe(14_999)
    expect(await historyOf(ben)).toEqual([
      ['withdrawal', -1, 'wallet', 'complete'],
      ['startingBalance', 15_000, 'wallet', undefined],
    ])
  })

  test('the whole balance: accepted, and the wallet is $0.00', async () => {
    const { t, ben } = await benWith(15_000)
    const transferId = await withdraw(t, ben, 15_000)
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'complete', walletAfterCents: 0 })
    expect(await walletOf(t, ben)).toBe(0)
    expect(transfersAtStripe().map((tr) => tr.amount)).toEqual([15_000])
  })

  test.each([
    ['$0.00', 0, 'WITHDRAWAL_INVALID'],
    ['a negative amount', -100, 'WITHDRAWAL_INVALID'],
    ['a fraction of a cent', 100.5, 'WITHDRAWAL_INVALID'],
    ['$0.01 more than the balance', 15_001, 'WITHDRAWAL_OVER_BALANCE'],
  ])('%s: rejected, no transfer, wallet unchanged', async (_, amountCents, code) => {
    const { t, ben } = await benWith(15_000)
    await expect(ben.as.mutation(api.withdrawals.withdraw, { amountCents })).rejects.toThrow(code)
    await drain(t)
    expect(stripeState.transferCalls).toBe(0)
    expect(await t.run((ctx) => ctx.db.query('transfers').collect())).toEqual([])
    expect(await walletOf(t, ben)).toBe(15_000)
  })
})

describe('Stripe refuses the transfer', () => {
  test('Refused, with a new "Withdrawal returned" entry that restores the wallet', async () => {
    const { t, ben } = await benWith(15_000)
    stripeState.transferAnswer = 'refuse'
    const transferId = await withdraw(t, ben, 6_000)
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'refused', confirmationId: null })
    expect(await walletOf(t, ben)).toBe(15_000)
    expect(await historyOf(ben)).toEqual([
      ['withdrawalReturned', 6_000, 'wallet', undefined],
      ['withdrawal', -6_000, 'wallet', 'refused'],
      ['startingBalance', 15_000, 'wallet', undefined],
    ])
    // The withdrawal's own entry is never edited.
    const { entries } = await readAll(t)
    expect(entries.filter((e) => e.transferId === transferId).map((e) => [e.kind, e.fromKind, e.toKind])).toEqual([
      ['withdrawal', 'wallet', 'bank'],
      ['withdrawalReturned', 'bank', 'wallet'],
    ])
  })
})

describe('no clear answer from Stripe', () => {
  test('stays Pending, wallet still lowered, until Stripe answers; then Complete with one transfer', async () => {
    const { t, ben } = await benWith(15_000)
    stripeState.transferAnswer = 'noAnswer'
    const transferId = await withdraw(t, ben, 6_000)
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'pending' })

    // Not tried again before a minute has passed.
    await safetyCheck(t)
    await drain(t)
    expect(stripeState.transferCalls).toBe(1)

    for (let minute = 1; minute <= 6; minute++) {
      vi.setSystemTime(START + minute * MINUTE)
      await safetyCheck(t)
      await drain(t)
    }
    expect(stripeState.transferCalls).toBe(7)
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'pending' })
    expect(await walletOf(t, ben)).toBe(9_000)
    expect((await historyOf(ben))[0]).toEqual(['withdrawal', -6_000, 'wallet', 'pending'])

    // The next try reaches Stripe, but its answer is lost: still Pending.
    stripeState.transferAnswer = 'lostAnswer'
    vi.setSystemTime(START + 7 * MINUTE)
    await safetyCheck(t)
    await drain(t)
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'pending' })
    expect(transfersAtStripe()).toHaveLength(1)

    // Then Stripe answers. The same idempotency key gets that same transfer back.
    stripeState.transferAnswer = 'ok'
    vi.setSystemTime(START + 8 * MINUTE)
    await safetyCheck(t)
    await drain(t)
    const [transfer] = transfersAtStripe()
    expect(transfersAtStripe()).toHaveLength(1)
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'complete', confirmationId: transfer.id })
    expect(await walletOf(t, ben)).toBe(9_000)

    // A Complete withdrawal isn't tried again.
    const calls = stripeState.transferCalls
    vi.setSystemTime(START + 20 * MINUTE)
    await safetyCheck(t)
    await drain(t)
    expect(stripeState.transferCalls).toBe(calls)
  })

  test('then a refusal: Refused, and the wallet restored once', async () => {
    const { t, ben } = await benWith(15_000)
    stripeState.transferAnswer = 'noAnswer'
    const transferId = await withdraw(t, ben, 6_000)
    stripeState.transferAnswer = 'refuse'
    for (let minute = 1; minute <= 3; minute++) {
      vi.setSystemTime(START + minute * MINUTE)
      await safetyCheck(t)
      await drain(t)
    }
    expect(await statusOf(ben, transferId)).toMatchObject({ status: 'refused' })
    expect(await walletOf(t, ben)).toBe(15_000)
    const { entries } = await readAll(t)
    expect(entries.filter((e) => e.kind === 'withdrawalReturned')).toHaveLength(1)
  })
})

describe('while Frozen', () => {
  test('Withdraw is refused with no transfer; allowed again once the debt is repaid', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    const casey = await addUser(t, 'Casey', 50_000)
    const groupId = await startGroupOf(ava, [ben, casey])
    // Ava misses rounds 1 and 2: Casey and then Ben receive the pot, and she owes Ben $50.
    rigDraws([2, 3], [1, 2])
    for (const at of [DUE, DUE + WEEK]) {
      for (const user of [ben, casey]) await payFromWallet(user, groupId)
      await runDue(t, at)
    }
    expect((await ava.as.query(api.users.me))!.isFrozen).toBe(true)
    const before = await walletOf(t, ava)
    await expect(ava.as.mutation(api.withdrawals.withdraw, { amountCents: 1_000 })).rejects.toThrow('ACCOUNT_FROZEN')
    await drain(t)
    expect(stripeState.transferCalls).toBe(0)
    expect(await walletOf(t, ava)).toBe(before)

    const [debt] = await ava.as.query(api.debts.listMine)
    await ava.as.action(api.paymentsActions.repayDebtFromWallet, { debtId: debt.id })
    expect((await ava.as.query(api.users.me))!.isFrozen).toBe(false)
    const transferId = await withdraw(t, ava, 1_000)
    expect(await statusOf(ava, transferId)).toMatchObject({ status: 'complete' })
  })
})

test('two withdrawals at once can\'t exceed the balance: one goes through, one is refused', async () => {
  const { t, ben } = await benWith(10_000)
  const results = await Promise.allSettled([
    ben.as.mutation(api.withdrawals.withdraw, { amountCents: 6_000 }),
    ben.as.mutation(api.withdrawals.withdraw, { amountCents: 6_000 }),
  ])
  await drain(t)
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  const rejected = results.find((r) => r.status === 'rejected')!
  expect(String(rejected.reason)).toContain('WITHDRAWAL_OVER_BALANCE')
  expect(transfersAtStripe().map((tr) => tr.amount)).toEqual([6_000])
  expect(await walletOf(t, ben)).toBe(4_000)
})

test('every wallet equals the sum of its money entries after withdrawals and a refusal', async () => {
  const { t, ben } = await benWith(15_000)
  const ava = await addUser(t, 'Ava', 5_000)
  await withdraw(t, ben, 6_000)
  stripeState.transferAnswer = 'refuse'
  await withdraw(t, ben, 2_500)
  await withdraw(t, ava, 5_000)
  stripeState.transferAnswer = 'ok'
  await withdraw(t, ava, 4_999)
  await withdraw(t, ben, 1)
  expect([await walletOf(t, ben), await walletOf(t, ava)]).toEqual([8_999, 1])
  await expectWalletsAddUp(t)
})

test("another user can't read a withdrawal", async () => {
  const { t, ben } = await benWith(15_000)
  const ava = await addUser(t, 'Ava')
  const transferId = await withdraw(t, ben, 1_000)
  expect(await statusOf(ava, transferId)).toBeNull()
  expect(await t.query(api.withdrawals.status, { transferId })).toBeNull()
})
