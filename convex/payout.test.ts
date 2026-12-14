// MH5 (Payout): the Testing criteria in SRS Section 4, and the transaction
// history its Demo step checks.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { resetStripe } from './fakeStripe.setup'
import { DAY_MS } from './lib/time'
import {
  addUser,
  newTest,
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

// As in contributions.test.ts: round 1 of a weekly group is due Dec 23, 11:45 AM.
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

// Ava, Ben and Casey in a $50 weekly group. Each has $150 before their security deposit.
async function threeMembers() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 15_000)
  const ben = await addUser(t, 'Ben', 15_000)
  const casey = await addUser(t, 'Casey', 15_000)
  const groupId = await startGroupOf(ava, [ben, casey])
  return { t, ava, ben, casey, all: [ava, ben, casey], groupId }
}

async function payAll(users: TestUser[], groupId: Id<'groups'>) {
  for (const user of users) await payFromWallet(user, groupId)
}

const recipientOf = async (t: T, round: number) => (await readAll(t)).rounds.find((r) => r.number === round)!.recipientId

describe("announcement: the recipient's name on every member's screen, no amount", () => {
  test('in the spotlight, the group page, group history and notifications, for every member', async () => {
    const { t, all, groupId } = await threeMembers()
    await payAll(all, groupId)
    rigDraws([1, 3])
    await runDue(t, DUE)

    const roundId = (await readAll(t)).rounds[0]._id
    for (const user of all) {
      // toEqual: exactly these fields, so nothing carries the amount.
      expect(await user.as.query(api.payouts.latest)).toEqual([
        { roundId, groupId, groupName: 'Demo Group', round: 1, name: 'Ben', at: DUE },
      ])
      const page = await pageOf(user, groupId)
      expect(page.lastPayout).toEqual({ roundId, round: 1, name: 'Ben', at: DUE })
      expect(page.history[0]).toMatchObject({ kind: 'announcement', name: 'Ben', at: DUE })
      const { items } = await user.as.query(api.notifications.list)
      const [notice, ...others] = items.filter((n) => n.kind === 'payoutAnnounced')
      expect(notice).toMatchObject({ at: DUE, read: false })
      expect(notice.params).toEqual({ name: 'Ben', group: 'Demo Group', groupId, round: 1 })
      expect(others).toEqual([])
    }
  })

  test("only the recipient's own page has their pot amount", async () => {
    const { t, ava, ben, casey, all, groupId } = await threeMembers()
    await payAll(all, groupId)
    rigDraws([1, 3])
    await runDue(t, DUE)
    expect((await pageOf(ben, groupId)).myPot).toEqual({ potCents: 15_000, debtsRepaidCents: 0 })
    expect((await pageOf(ava, groupId)).myPot).toBeNull()
    expect((await pageOf(casey, groupId)).myPot).toBeNull()
  })

  test('a non-member and a logged-out caller see nothing', async () => {
    const { t, groupId } = await threeMembers()
    const dana = await addUser(t, 'Dana')
    await runDue(t, DUE)
    expect(await dana.as.query(api.payouts.latest)).toEqual([])
    expect(await dana.as.query(api.groups.page, { groupId })).toBeNull()
    expect(await t.query(api.payouts.latest)).toEqual([])
  })
})

describe("the recipient's wallet", () => {
  test("rises by the round's collected contributions, and the group balance goes to $0", async () => {
    const { t, ava, ben, casey, all, groupId } = await threeMembers()
    await payAll(all, groupId)
    rigDraws([0, 3])
    // Nothing happens before the payout deadline.
    await runDue(t, DUE - 1_000)
    expect(await walletOf(t, ava)).toBe(5_000)
    expect(await pageOf(ava, groupId)).toMatchObject({ balanceCents: 15_000, lastPayout: null })

    await runDue(t, DUE)
    expect(await walletOf(t, ava)).toBe(20_000)
    expect(await walletOf(t, ben)).toBe(5_000)
    expect(await walletOf(t, casey)).toBe(5_000)
    const page = await pageOf(ben, groupId)
    expect(page.balanceCents).toBe(0)
    expect(page.ledger[0]).toMatchObject({ kind: 'pot', name: 'Ava', amountCents: 15_000, paidOut: true, at: DUE })
    // Round 2 is open, with everyone Unpaid.
    expect(page.nextPayout).toEqual({ round: 2, dueAt: DUE + WEEK })
    expect(page.members.map((m) => [m.name, m.paidThisRound, m.receivedPot])).toEqual([
      ['Ava', false, true],
      ['Ben', false, false],
      ['Casey', false, false],
    ])
  })

  test('contributions paid from security deposits count', async () => {
    const { t, ava, ben, groupId } = await threeMembers()
    await payAll([ava, ben], groupId)
    rigDraws([0, 3])
    await runDue(t, DUE)
    expect(await walletOf(t, ava)).toBe(20_000)
  })
})

describe('the group ledger', () => {
  test('a contribution shows its round, paid or covered by a security deposit; nothing else does', async () => {
    const { t, ava, ben, casey, all, groupId } = await threeMembers()
    // Casey misses round 1, and her security deposit covers it. Everyone pays round 2.
    await payAll([ava, ben], groupId)
    rigDraws([0, 3], [0, 2])
    await runDue(t, DUE)
    await payAll(all, groupId)
    await runDue(t, DUE + WEEK)

    const { ledger } = await pageOf(casey, groupId)
    const lines = ledger.map((e) => [e.kind, e.name, e.round]).sort()
    expect(lines).toEqual(
      [
        ['securityDeposit', 'Ava', null],
        ['securityDeposit', 'Ben', null],
        ['securityDeposit', 'Casey', null],
        ['contribution', 'Ava', 1],
        ['contribution', 'Ben', 1],
        ['contributionFromDeposit', 'Casey', 1],
        ['pot', 'Ava', null],
        ['contribution', 'Ava', 2],
        ['contribution', 'Ben', 2],
        ['contribution', 'Casey', 2],
        ['pot', 'Ben', null],
      ].sort(),
    )
  })
})

describe('random draw', () => {
  test('30 draws with 3 eligible members: each picked at least once, a past recipient never', async () => {
    const picked: string[] = []
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(START)
      const t = newTest()
      const users: TestUser[] = []
      for (const name of ['Ava', 'Ben', 'Casey', 'Dana']) users.push(await addUser(t, name, 5_000))
      await startGroupOf(users[0], users.slice(1))
      // Dana receives the pot in round 1.
      rigDraws([3, 4])
      await runDue(t, DUE)
      vi.restoreAllMocks()
      expect(await recipientOf(t, 1)).toBe(users[3].userId)

      // Round 2 is a real draw.
      await runDue(t, DUE + WEEK)
      const recipientId = await recipientOf(t, 2)
      picked.push(users.find((u) => u.userId === recipientId)!.name)
    }
    expect(picked).toHaveLength(30)
    expect([...new Set(picked)].sort()).toEqual(['Ava', 'Ben', 'Casey'])
  }, 60_000)
})

describe('every contribution Missed', () => {
  test('the recipient is still announced, with a $0 pot', async () => {
    const { t, all, groupId } = await threeMembers()
    // Round 1 uses Ben's and Casey's security deposits, and round 2 uses Ava's.
    rigDraws([0, 3], [0, 2])
    await runDue(t, DUE + WEEK)
    const before = await Promise.all(all.map((u) => walletOf(t, u)))

    // Round 3: no one pays, and no security deposit is left to cover it.
    await runDue(t, DUE + 2 * WEEK)
    const { rounds, entries } = await readAll(t)
    expect(rounds[2]).toMatchObject({ potCents: 0, processedAt: DUE + 2 * WEEK })
    for (const user of all) {
      const page = await pageOf(user, groupId)
      expect(page).toMatchObject({ lastPayout: { round: 3, name: 'Casey' }, myPot: null, status: 'completed' })
    }
    expect(await Promise.all(all.map((u) => walletOf(t, u)))).toEqual(before)
    // $0 moves no money, so it has no entry.
    expect(entries.filter((e) => e.roundId === rounds[2]._id)).toEqual([])
  })
})

describe('after the final round', () => {
  test('every member received the pot once, Unused security deposits returned, group Completed', async () => {
    const { t, ava, ben, casey, all, groupId } = await threeMembers()
    // Casey misses round 1, which her security deposit covers. Everyone pays the rest.
    await payAll([ava, ben], groupId)
    rigDraws([0, 3], [0, 2])
    await runDue(t, DUE)
    for (const round of [1, 2]) {
      await payAll(all, groupId)
      await runDue(t, DUE + round * WEEK)
    }

    const { groups, rounds, deposits, entries, contributions } = await readAll(t)
    expect(groups[0]).toMatchObject({ status: 'completed', balanceCents: 0, endedAt: DUE + 2 * WEEK })
    expect(rounds.map((r) => r.potCents)).toEqual([15_000, 15_000, 15_000])
    expect(rounds.map((r) => r.recipientId).sort()).toEqual(all.map((u) => u.userId).sort())
    expect(deposits.map((d) => [d.userId, d.state])).toEqual([
      [ava.userId, 'returned'],
      [ben.userId, 'returned'],
      [casey.userId, 'used'],
    ])
    expect(entries.filter((e) => e.kind === 'returnedDeposit').map((e) => [e.toUserId, e.amountCents])).toEqual([
      [ava.userId, 5_000],
      [ben.userId, 5_000],
    ])
    // Everyone paid in $150 and received $150.
    for (const user of all) expect(await walletOf(t, user)).toBe(15_000)
    // No round 4 opened.
    expect(contributions).toHaveLength(9)
    expect(await pageOf(casey, groupId)).toMatchObject({ status: 'completed', nextPayout: null, myDeposit: { state: 'used' } })
    expect(await pageOf(ava, groupId)).toMatchObject({ myDeposit: { state: 'returned' } })
  })

  test('a Completed group no longer counts toward the 5-group limit', async () => {
    const { t, ava } = await threeMembers()
    expect((await ava.as.query(api.groups.listMine)).openCount).toBe(1)
    await runDue(t, DUE + 2 * WEEK)
    expect((await ava.as.query(api.groups.listMine)).openCount).toBe(0)
  })
})

describe('transaction history', () => {
  test("the user's own entries only, newest first, signed, with their source", async () => {
    const { t, ava, ben, casey, groupId } = await threeMembers()
    await payAll([ava, ben], groupId)
    rigDraws([0, 3])
    await runDue(t, DUE)
    const historyOf = async (user: TestUser) =>
      (await user.as.query(api.transactions.listMine)).map((e) => [
        e.kind,
        (e.incoming ? 1 : -1) * e.amountCents,
        e.source,
        e.groupName,
      ])
    expect(await historyOf(ava)).toEqual([
      ['pot', 15_000, 'wallet', 'Demo Group'],
      ['contribution', -5_000, 'wallet', 'Demo Group'],
      ['securityDeposit', -5_000, 'wallet', 'Demo Group'],
      ['startingBalance', 15_000, 'wallet', null],
    ])
    expect(await historyOf(casey)).toEqual([
      ['contributionFromDeposit', -5_000, 'securityDeposit', 'Demo Group'],
      ['securityDeposit', -5_000, 'wallet', 'Demo Group'],
      ['startingBalance', 15_000, 'wallet', null],
    ])
    expect(await t.query(api.transactions.listMine)).toEqual([])
  })
})
