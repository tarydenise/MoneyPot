// Cancel group, automatic cancellation and the scheduled job (build spec
// sections 3 and 4), with build check 8 from section 8. Built, not a requirement.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import { payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import { DAY_MS } from './lib/time'
import {
  addUser,
  createByCard,
  createByWallet,
  enterCode,
  expectWalletsAddUp,
  joinByWallet,
  newTest,
  openJoin,
  readAll,
  walletOf,
  type T,
  type TestUser,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

const NOW = Date.parse('2026-12-16T17:00:00Z')

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

// Lets time pass, running any scheduled job that comes due.
async function pass(t: T, ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  await t.finishInProgressScheduledFunctions()
}

const jobs = async (t: T) =>
  await t.run(async (ctx) => {
    const all = await ctx.db.system.query('_scheduled_functions').collect()
    return all.filter((job) => job.name.includes('runJob') && job.state.kind === 'pending')
  })

const statuses = async (t: T) => (await readAll(t)).groups.map((g) => g.status)

// Ava paid by card, Ben from his wallet, and Casey has a pending invite.
async function joiningGroup() {
  const t = newTest()
  const ava = await addUser(t, 'Ava')
  const ben = await addUser(t, 'Ben', 15_000)
  const casey = await addUser(t, 'Casey')
  const { groupId } = await createByCard(t, ava)
  const code = (await ava.as.query(api.groups.page, { groupId }))!.inviteCode!
  await joinByWallet(ben, { groupId, code })
  await enterCode(casey, code)
  return { t, ava, ben, casey, groupId, code }
}

async function expectRefunded({ t, ava, ben, casey, groupId }: Awaited<ReturnType<typeof joiningGroup>>) {
  // A card security deposit is refunded to the wallet too.
  expect(await walletOf(t, ava)).toBe(5_000)
  expect(await walletOf(t, ben)).toBe(15_000)
  expect(await walletOf(t, casey)).toBe(0)
  await expectWalletsAddUp(t)

  const { invites, deposits } = await readAll(t)
  expect(invites).toEqual([])
  expect(deposits.map((d) => d.state)).toEqual(['refunded', 'refunded'])
  for (const user of [ava, ben]) {
    const page = (await user.as.query(api.groups.page, { groupId }))!
    expect(page).toMatchObject({ status: 'cancelled', inviteCode: null, myDeposit: { state: 'refunded' } })
    expect(page.ledger.filter((e) => e.kind === 'refund').map((e) => [e.name, e.amountCents, e.paidOut]).sort()).toEqual([
      ['Ava', 5_000, true],
      ['Ben', 5_000, true],
    ])
    expect(page.history.map((e) => e.kind)).toEqual(['cancel', 'join', 'join'])
    expect((await cancelledNotices(user)).map((n) => n.params.group)).toEqual(['Demo Group'])
  }
  expect(await cancelledNotices(casey)).toEqual([])
}

async function cancelledNotices(user: TestUser) {
  const { items } = await user.as.query(api.notifications.list)
  return items.filter((n) => n.kind === 'groupCancelled')
}

describe('build check 8: Cancel group refunds every security deposit', () => {
  test('wallets, states, ledger, history, invites and notifications', async () => {
    const s = await joiningGroup()
    await s.ava.as.mutation(api.groups.cancel, { groupId: s.groupId })
    await expectRefunded(s)
    await expect(enterCode(s.casey, s.code)).rejects.toThrow('INVITE_CODE_INVALID')
  })

  test('works for the organizer alone in the group', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 5_000)
    const { groupId } = await createByWallet(ava)
    await ava.as.mutation(api.groups.cancel, { groupId })
    expect(await walletOf(t, ava)).toBe(5_000)
  })

  test('refused for other members, and once the group is Active or already cancelled', async () => {
    const { t, ava, ben, groupId } = await joiningGroup()
    await expect(ben.as.mutation(api.groups.cancel, { groupId })).rejects.toThrow('NOT_ORGANIZER')
    await ava.as.mutation(api.groups.closeJoining, { groupId })
    await expect(ava.as.mutation(api.groups.cancel, { groupId })).rejects.toThrow('GROUP_NOT_JOINING')
    expect(await walletOf(t, ben)).toBe(10_000)

    const other = await createByWallet(ben)
    await ben.as.mutation(api.groups.cancel, { groupId: other.groupId })
    await expect(ben.as.mutation(api.groups.cancel, { groupId: other.groupId })).rejects.toThrow('GROUP_NOT_JOINING')
    expect(await walletOf(t, ben)).toBe(10_000)
  })
})

describe('build check 8: automatic cancellation refunds every security deposit', () => {
  test('14 days after creation and not a moment before, recorded at its due time', async () => {
    const s = await joiningGroup()
    const { cancelsAt, createdAt } = (await readAll(s.t)).groups[0]
    expect(cancelsAt - createdAt).toBe(14 * DAY_MS)

    await pass(s.t, cancelsAt - Date.now() - 1_000)
    expect(await statuses(s.t)).toEqual(['joining'])
    await pass(s.t, 2_000)
    expect(await statuses(s.t)).toEqual(['cancelled'])
    await expectRefunded(s)
    const { groups, history } = await readAll(s.t)
    expect(groups[0].endedAt).toBe(cancelsAt)
    expect(history.find((h) => h.kind === 'cancel')!.at).toBe(cancelsAt)
    expect(await jobs(s.t)).toEqual([])
  })

  test('a group that started is not cancelled', async () => {
    const { t, ava, groupId } = await joiningGroup()
    await ava.as.mutation(api.groups.closeJoining, { groupId })
    // The job moves on from the cancellation to round 1's reminder.
    const { rounds } = await readAll(t)
    expect((await jobs(t)).map((j) => j.scheduledTime)).toEqual([rounds[0].remindAt])
    await pass(t, 15 * DAY_MS)
    await t.mutation(internal.events.safetyCheck, {})
    // Both rounds were paid out instead.
    expect(await statuses(t)).toEqual(['completed'])
    expect((await readAll(t)).history.some((h) => h.kind === 'cancel')).toBe(false)
  })
})

describe('build check 1: a late card security deposit for a cancelled or closed group', () => {
  test.each(['cancel', 'closeJoining'] as const)('%s: the money goes to the wallet and the user is not added', async (how) => {
    const { t, ava, casey, groupId, code } = await joiningGroup()
    const { cardPaymentId, paymentIntentId } = await openJoin(t, casey, { groupId, code })
    payByCard(paymentIntentId)
    await ava.as.mutation(api.groups[how], { groupId })
    await pass(t, 1_000)
    expect((await casey.as.query(api.payments.status, { cardPaymentId }))!.outcome).toBe('toWallet')
    expect(await walletOf(t, casey)).toBe(5_000)
    expect((await readAll(t)).memberships).toHaveLength(2)
    await expectWalletsAddUp(t)
  })

  test('not paid yet: cancelled at Stripe, with no charge', async () => {
    const { t, ava, casey, groupId, code } = await joiningGroup()
    const { paymentIntentId } = await openJoin(t, casey, { groupId, code })
    await ava.as.mutation(api.groups.cancel, { groupId })
    await pass(t, 1_000)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(await walletOf(t, casey)).toBe(0)
  })
})

describe('the scheduled job', () => {
  test('one job waits for the earliest event, and moves on to the next', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const first = await createByWallet(ava, { name: 'First' })
    await pass(t, DAY_MS)
    await createByWallet(ava, { name: 'Second' })
    const { groups } = await readAll(t)
    expect((await jobs(t)).map((j) => j.scheduledTime)).toEqual([groups[0].cancelsAt])

    await ava.as.mutation(api.groups.cancel, { groupId: first.groupId })
    expect((await jobs(t)).map((j) => j.scheduledTime)).toEqual([groups[1].cancelsAt])
    await pass(t, 14 * DAY_MS)
    expect(await statuses(t)).toEqual(['cancelled', 'cancelled'])
  })

  test('the demo offset is taken off the time it waits', async () => {
    const t = newTest()
    await t.run(async (ctx) => ctx.db.insert('appClock', { offsetMs: 3 * DAY_MS, deadlineMinuteOfDay: 705 }))
    const ava = await addUser(t, 'Ava', 50_000)
    await createByWallet(ava)
    const [group] = (await readAll(t)).groups
    expect((await jobs(t)).map((j) => j.scheduledTime)).toEqual([group.cancelsAt - 3 * DAY_MS])
    await pass(t, 14 * DAY_MS + 1_000)
    expect(await statuses(t)).toEqual(['cancelled'])
  })

  test('skipped events run in date order, each at its own time', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    for (const name of ['First', 'Second', 'Third']) {
      await createByWallet(ava, { name })
      await pass(t, DAY_MS)
    }
    // The clock jumps past all three, as Advance Time will do.
    await t.run(async (ctx) => ctx.db.insert('appClock', { offsetMs: 30 * DAY_MS, deadlineMinuteOfDay: 705 }))
    await t.mutation(internal.events.safetyCheck, {})
    const { groups, history } = await readAll(t)
    const cancels = history.filter((h) => h.kind === 'cancel')
    expect(cancels.map((h) => [h.groupId, h.at])).toEqual(groups.map((g) => [g._id, g.cancelsAt]))
    expect(await walletOf(t, ava)).toBe(50_000)
    await expectWalletsAddUp(t)
  })
})

describe('the safety check', () => {
  test('cancels an overdue group when the job is missing, once', async () => {
    const s = await joiningGroup()
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query('scheduledJob').unique())!
      await ctx.scheduler.cancel(row.jobId)
    })
    await pass(s.t, 14 * DAY_MS + 1_000)
    expect(await statuses(s.t)).toEqual(['joining'])
    await s.t.mutation(internal.events.safetyCheck, {})
    await s.t.mutation(internal.events.safetyCheck, {})
    await expectRefunded(s)
  })

  test('puts a missing job back, and leaves a waiting one alone', async () => {
    const { t } = await joiningGroup()
    const before = await jobs(t)
    await t.mutation(internal.events.safetyCheck, {})
    expect((await jobs(t)).map((j) => j._id)).toEqual(before.map((j) => j._id))
    await t.run(async (ctx) => ctx.scheduler.cancel(before[0]._id))
    expect(await jobs(t)).toEqual([])
    await t.mutation(internal.events.safetyCheck, {})
    expect((await jobs(t)).map((j) => j.scheduledTime)).toEqual(before.map((j) => j.scheduledTime))
  })

  test("closes a card payment that Stripe couldn't cancel the first time, and leaves usable ones open", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { t, ava, ben, casey, groupId, code } = await joiningGroup()
    const { paymentIntentId } = await openJoin(t, casey, { groupId, code })
    const usable = await openJoin(t, casey, await createByWallet(ben, { name: 'Other' }))
    stripeState.beforeCancel = () => {
      throw new Error('Stripe is down')
    }
    await ava.as.mutation(api.groups.cancel, { groupId })
    await pass(t, 1_000)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('requires_payment_method')

    stripeState.beforeCancel = undefined
    await t.mutation(internal.events.safetyCheck, {})
    await pass(t, 1_000)
    log.mockRestore()
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(stripeState.payments.get(usable.paymentIntentId)!.status).toBe('requires_payment_method')
  })
})
