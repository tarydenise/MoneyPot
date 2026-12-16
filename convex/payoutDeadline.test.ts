// The payout deadline itself (build spec sections 4 and 5): the card check, the
// order of the passes, all or nothing, and never twice. Build checks 3 and 4.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import { charged, deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import { DAY_MS, ROOM_MS, mountainParts } from './lib/time'
import {
  addUser,
  contributionOf,
  drain,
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

async function demoGroup() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 50_000)
  const ben = await addUser(t, 'Ben', 50_000)
  const groupId = await startGroupOf(ava, [ben])
  return { t, ava, ben, groupId }
}

/** Everything that matters about money and rounds, to show that nothing changed. */
async function snapshot(t: T) {
  const { groups, rounds, contributions, deposits, debts, entries, wallets, history, notifications } = await readAll(t)
  return { groups, rounds, contributions, deposits, debts, entries, wallets, history, notifications }
}

const jobsNamed = async (t: T, name: string) =>
  await t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect()).filter((job) => job.name.includes(name)),
  )

describe('build check 3: the card check', () => {
  test('a card that succeeded just before the payout deadline is Paid, though its webhook arrives late, and once', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)
    vi.setSystemTime(DUE - 1_000)
    const { cardPaymentId, paymentIntentId } = await openContribution(t, ava, groupId)
    payByCard(paymentIntentId)
    rigDraws([1, 2])
    await runDue(t, DUE)

    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ status: 'succeeded', outcome: 'paid' })
    expect((await pageOf(ava, groupId)).myContributions[0]).toMatchObject({ status: 'paid' })
    // Ben's pot includes it, and the ledger shows it before the pot.
    expect((await pageOf(ben, groupId)).ledger.slice(0, 2)).toMatchObject([
      { kind: 'pot', amountCents: 10_000 },
      { kind: 'contribution', name: 'Ava', amountCents: 5_000, at: DUE },
    ])
    const after = await snapshot(t)
    vi.setSystemTime(DUE + 3_600_000)
    expect(await deliver(t, paymentIntentId)).toBe(200)
    expect(await snapshot(t)).toEqual(after)
    expect(charged()).toHaveLength(1)
  })

  test('a payment never finished is cancelled at Stripe, and the contribution becomes Missed', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)
    const { cardPaymentId, paymentIntentId } = await openContribution(t, ava, groupId)
    rigDraws([1, 2])
    await runDue(t, DUE)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ status: 'cancelled' })
    expect((await pageOf(ava, groupId)).myContributions[0]).toMatchObject({ status: 'missed', coveredByDeposit: true })
  })

  test('the card succeeds while it is being cancelled: Paid', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)
    await openContribution(t, ava, groupId)
    stripeState.beforeCancel = payByCard
    await runDue(t, DUE)
    expect((await pageOf(ava, groupId)).myContributions[0]).toMatchObject({ status: 'paid' })
  })

  test("Stripe can't be reached: nothing changes, and the payout deadline finishes on a later try", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { t, ava, ben, groupId } = await demoGroup()
    await payFromWallet(ben, groupId)
    const { paymentIntentId } = await openContribution(t, ava, groupId)
    // Another group is due at the same time, with no card payment open. It waits too.
    const other = await startGroupOf(ben, [ava], { name: 'Other' })
    const before = await snapshot(t)
    stripeState.beforeCancel = () => {
      throw new Error('Stripe is down')
    }
    await runDue(t, DUE)
    // A minute later, the safety check tries again, and Stripe is still down.
    vi.setSystemTime(DUE + 60_000)
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    expect(log).toHaveBeenCalled()
    const without = (s: Awaited<ReturnType<typeof snapshot>>) => ({
      ...s,
      // The reminder and the room opening come before the payout deadline, so they run.
      rounds: s.rounds.map((r) => ({ ...r, remindAt: undefined, roomOpensAt: undefined, roomClosesAt: undefined })),
      notifications: s.notifications.filter((n) => n.kind !== 'contributionReminder' && n.kind !== 'roomOpened'),
    })
    expect(without(await snapshot(t))).toEqual(without(before))
    expect((await jobsNamed(t, 'checkCardsAtDeadline')).map((j) => j.state.kind)).toEqual(['failed', 'failed'])

    // Stripe is back, and the card had gone through.
    stripeState.beforeCancel = undefined
    payByCard(paymentIntentId)
    vi.setSystemTime(DUE + 120_000)
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    expect((await pageOf(ava, groupId)).myContributions[0]).toMatchObject({ status: 'paid' })
    for (const id of [groupId, other]) expect((await pageOf(ava, id)).lastPayout).toMatchObject({ round: 1, at: DUE })
  })

  test('one check at a time: overlapping jobs do not start another', async () => {
    const { t, ava, groupId } = await demoGroup()
    await openContribution(t, ava, groupId)
    vi.setSystemTime(DUE)
    for (let i = 0; i < 3; i++) await t.mutation(internal.events.runJob, {})
    await t.mutation(internal.events.safetyCheck, {})
    await drain(t)
    expect(await jobsNamed(t, 'checkCardsAtDeadline')).toHaveLength(1)
    expect((await pageOf(ava, groupId)).lastPayout).toMatchObject({ round: 1 })
  })

  test("only the due round's payments are checked, not another group's", async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    vi.setSystemTime(START + DAY_MS)
    const later = await startGroupOf(ben, [ava], { name: 'Later' })
    await openContribution(t, ava, groupId)
    const { paymentIntentId } = await openContribution(t, ava, later)
    await runDue(t, DUE)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('requires_payment_method')
    expect((await contributionOf(ava, later)).status).toBe('unpaid')
  })
})

describe('build check 4: monthly payout days from the 29th to the 31st', () => {
  test.each([
    ['31st', '2027-01-31T20:00:00Z', [[2, 28], [3, 31], [4, 30]]],
    ['30th', '2027-01-30T20:00:00Z', [[2, 28], [3, 30], [4, 30]]],
    ['29th, with a leap day', '2028-01-29T20:00:00Z', [[2, 29], [3, 29], [4, 29]]],
  ])("started on the %s: each round pays out on its day, or the month's last day", async (_, startedAt, days) => {
    vi.setSystemTime(Date.parse(startedAt))
    const t = newTest()
    const users: TestUser[] = []
    for (const name of ['Ava', 'Ben', 'Casey']) users.push(await addUser(t, name, 50_000))
    const groupId = await startGroupOf(users[0], users.slice(1), { frequency: 'monthly' })
    const paidOut = []
    for (const { dueAt } of (await readAll(t)).rounds) {
      for (const user of users) await payFromWallet(user, groupId)
      const before = (await pageOf(users[0], groupId)).lastPayout?.round ?? 0
      await runDue(t, dueAt - 1_000)
      expect((await pageOf(users[0], groupId)).lastPayout?.round ?? 0).toBe(before)
      await runDue(t, dueAt)
      const { at, round } = (await pageOf(users[0], groupId)).lastPayout!
      expect(round).toBe(before + 1)
      const { month, day, hour, minute } = mountainParts(at)
      expect([hour, minute]).toEqual([11, 45])
      paidOut.push([month, day])
    }
    expect(paidOut).toEqual(days)
    expect((await pageOf(users[0], groupId)).status).toBe('completed')
  })
})

describe('groups due at the same moment', () => {
  // "First" starts before "Second". Both are due at DUE.
  async function twoGroups() {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    vi.setSystemTime(START + 60_000)
    const second = await startGroupOf(ben, [ava], { name: 'Second' })
    // Moved back, so it started first but was created last.
    const first = await startGroupOf(ava, [ben], { name: 'First' })
    await t.run(async (ctx) => ctx.db.patch('groups', first, { startedAt: START }))
    return { t, ava, ben, first, second }
  }

  test('run in one mutation: earliest start first, and pass 1 for both before pass 2 for either', async () => {
    const { t, first, second } = await twoGroups()
    vi.setSystemTime(DUE)
    // One call, with nothing scheduled in between.
    await t.mutation(internal.events.runJob, {})
    const { entries, rounds } = await readAll(t)
    const atDue = entries.filter((e) => e.at === DUE)
    expect(atDue.map((e) => [e.groupId, e.kind])).toEqual([
      [first, 'contributionFromDeposit'],
      [second, 'contributionFromDeposit'],
      [first, 'pot'],
      [second, 'pot'],
    ])
    expect(rounds.filter((r) => r.processedAt === DUE)).toHaveLength(2)
  })

  test('the same start: earliest creation first', async () => {
    const { t, first, second } = await twoGroups()
    await t.run(async (ctx) => {
      const { startedAt } = (await ctx.db.get('groups', second))!
      await ctx.db.patch('groups', first, { startedAt, createdAt: START })
    })
    vi.setSystemTime(DUE)
    await t.mutation(internal.events.runJob, {})
    const pots = (await readAll(t)).entries.filter((e) => e.kind === 'pot')
    expect(pots.map((e) => e.groupId)).toEqual([first, second])
  })

  test('a failure in the last group leaves nothing changed in any of them', async () => {
    const { t, first, second } = await twoGroups()
    // The round has no one left to receive the pot, which can't happen normally.
    const rounds = (await readAll(t)).rounds.filter((r) => r.groupId === second)
    await t.run(async (ctx) => {
      const members = await ctx.db.query('memberships').withIndex('by_group', (q) => q.eq('groupId', second)).collect()
      for (const [i, { _id }] of rounds.entries()) await ctx.db.patch('rounds', _id, { recipientId: members[i].userId })
    })
    const before = await snapshot(t)
    vi.setSystemTime(DUE)
    await expect(t.mutation(internal.events.runJob, {})).rejects.toThrow('no member left')
    expect(await snapshot(t)).toEqual(before)
    expect(before.groups.find((g) => g._id === first)!.status).toBe('active')
  })
})

describe('a round never runs twice', () => {
  test('repeated and overlapping jobs, and the safety check, change nothing more', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    for (const user of [ava, ben]) await payFromWallet(user, groupId)
    vi.setSystemTime(DUE)
    await Promise.all([
      t.mutation(internal.events.runJob, {}),
      t.mutation(internal.events.safetyCheck, {}),
      t.mutation(internal.events.runJob, {}),
    ])
    await drain(t)
    const after = await snapshot(t)
    expect(after.entries.filter((e) => e.kind === 'pot')).toHaveLength(1)
    expect(after.history.filter((h) => h.kind === 'announcement')).toHaveLength(1)
    await t.mutation(internal.events.runJob, {})
    await t.action(internal.paymentsActions.checkCardsAtDeadline, { dueAt: DUE })
    await drain(t)
    expect(await snapshot(t)).toEqual(after)
  })
})

describe('the scheduled job', () => {
  test('waits for each event in turn: reminder, room opening, payout deadline, room closing', async () => {
    const { t } = await demoGroup()
    const waitingFor = async () => (await t.run(async (ctx) => ctx.db.query('scheduledJob').collect())).map((j) => j.runAt)
    await runDue(t, DUE - 2 * DAY_MS)
    expect(await waitingFor()).toEqual([DUE - ROOM_MS])
    await runDue(t, DUE - ROOM_MS)
    expect(await waitingFor()).toEqual([DUE])
    await runDue(t, DUE)
    expect(await waitingFor()).toEqual([DUE + ROOM_MS])
    await runDue(t, DUE + ROOM_MS)
    expect(await waitingFor()).toEqual([DUE + WEEK - 2 * DAY_MS])
    await runDue(t, DUE + WEEK)
    expect(await waitingFor()).toEqual([DUE + WEEK + ROOM_MS])
    await runDue(t, DUE + WEEK + ROOM_MS)
    expect(await waitingFor()).toEqual([])
  })

  test('runs each payout deadline on its own, and then schedules the next event', async () => {
    vi.useRealTimers()
    vi.useFakeTimers()
    vi.setSystemTime(START)
    const { t, ava, groupId } = await demoGroup()
    // Nothing else starts it: time passes, and the waiting job runs by itself.
    for (const [until, round] of [[DUE - 1_000, 0], [DUE + 2_000, 1], [DUE + WEEK + 2_000, 2]]) {
      await vi.advanceTimersByTimeAsync(until - Date.now())
      await t.finishInProgressScheduledFunctions()
      expect((await pageOf(ava, groupId)).lastPayout?.round ?? 0).toBe(round)
    }
    expect((await jobsNamed(t, 'runJob')).filter((j) => j.state.kind === 'failed')).toEqual([])
    expect(await walletOf(t, ava)).toBeGreaterThan(0)
  })
})
