// Advance Time (build spec section 7): Ava only, future only, and every skipped
// event runs in date order.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import { payByCard, resetStripe } from './fakeStripe.setup'
import { DAY_MS } from './lib/time'
import {
  addUser,
  createByWallet,
  drain,
  newTest,
  openContribution,
  pageOf,
  payFromWallet,
  readAll,
  startGroupOf,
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

async function demo() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 50_000)
  const ben = await addUser(t, 'Ben', 50_000)
  await t.run(async (ctx) => {
    await ctx.db.patch('users', ava.userId, { isAdmin: true })
    await ctx.db.insert('appClock', { offsetMs: 0, deadlineMinuteOfDay: 11 * 60 + 45 })
  })
  return { t, ava, ben }
}

/** MoneyPot's time. Creating test data can move the fake clock on by a few milliseconds. */
const timeFor = async (user: TestUser) => Math.floor((await user.as.mutation(api.clock.now, {})) / 1_000) * 1_000

async function advance(t: T, user: TestUser, to: number) {
  await user.as.mutation(api.demo.advanceTime, { to })
  await drain(t)
}

test('only Ava can use it', async () => {
  const { t, ben } = await demo()
  await expect(advance(t, ben, DUE)).rejects.toMatchObject({ data: { code: 'NOT_ADMIN' } })
  await expect(t.mutation(api.demo.advanceTime, { to: DUE })).rejects.toMatchObject({ data: { code: 'NOT_SIGNED_IN' } })
  expect(await timeFor(ben)).toBe(START)
})

test.each([
  ['the current time', START],
  ['an earlier time', START - 1_000],
  ['part of a second', START + 1_500],
  ['not a time', NaN],
  ['too far to be a date', 9e15],
])('refuses %s', async (_, to) => {
  const { t, ava } = await demo()
  await expect(advance(t, ava, to)).rejects.toMatchObject({ data: { code: 'TIME_INVALID' } })
  expect(await timeFor(ava)).toBe(START)
})

test('sets MoneyPot time to the second, and can be used again, but never back', async () => {
  const { t, ava } = await demo()
  await advance(t, ava, DUE - 30_000)
  expect(await timeFor(ava)).toBe(DUE - 30_000)
  await expect(advance(t, ava, DUE - 60_000)).rejects.toMatchObject({ data: { code: 'TIME_INVALID' } })
  await advance(t, ava, DUE + 5_000)
  expect(await timeFor(ava)).toBe(DUE + 5_000)
})

test('30 seconds before a payout deadline: nothing pays out yet, and the job waits for the deadline', async () => {
  const { t, ava, ben } = await demo()
  const groupId = await startGroupOf(ava, [ben])
  await advance(t, ava, DUE - 30_000)
  expect((await pageOf(ava, groupId)).lastPayout).toBeNull()
  const job = await t.run(async (ctx) => await ctx.db.query('scheduledJob').unique())
  expect(Math.abs(job!.runAt - (START + 30_000))).toBeLessThan(1_000)
})

test('runs every skipped event in date order, across payout deadlines', async () => {
  const { t, ava, ben } = await demo()
  const groupId = await startGroupOf(ava, [ben])
  const waiting = await createByWallet(ben, { name: 'Waiting' })
  const waitingId = typeof waiting === 'string' ? waiting : waiting.groupId
  await payFromWallet(ben, groupId)
  // Ava's card went through, but its webhook hasn't arrived.
  payByCard((await openContribution(t, ava, groupId)).paymentIntentId)
  await advance(t, ava, DUE + 5 * WEEK)

  const page = await pageOf(ava, groupId)
  expect(page.status).toBe('completed')
  expect(page.myContributions.map((c) => c.status).sort()).toEqual(['missed', 'paid'])
  expect((await pageOf(ben, waitingId)).status).toBe('cancelled')
  const { rounds, history } = await readAll(t)
  expect(rounds.map((r) => r.processedAt)).toEqual([DUE, DUE + WEEK])
  // Each event is recorded at the time it was due, in the order it happened.
  const skipped = history.filter((h) => h.at > START).map((h) => h.at)
  expect(skipped.length).toBeGreaterThanOrEqual(3)
  expect(skipped).toEqual([...skipped].sort((a, b) => a - b))
})
