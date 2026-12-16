// Build item 1: the seed matches the SRS Section 4 Demo (Accounts and Seed
// data) and build spec section 7, and Reset Demo re-seeds it.
import presenceTest from '@convex-dev/presence/test'
import { convexTest, type TestConvex } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'
import { presence } from './lib/rooms'
import { ROOM_MS, mountainMinuteOfDay } from './lib/time'

const modules = import.meta.glob('./**/*.ts')

// Stripe is replaced: the fake keeps any customer it's given, always returns
// one 0077 card, and gives each seed charge a new ID. A test can make it fail.
// The real Stripe steps are tested in stripeSeed.test.ts.
const stripeFake = vi.hoisted(() => ({ fails: false }))
vi.mock('./lib/stripeSeed', () => {
  let charges = 0
  const card = (who: string) => ({ stripePaymentMethodId: `pm_${who}_0077`, brand: 'visa', last4: '0077' })
  return {
    SEED_CHARGE_CENTS: 25_000,
    prepareSeedStripe: async (people: { ava: { stripeCustomerId?: string }; ben: { stripeCustomerId?: string } }) => {
      if (stripeFake.fails) throw new Error('Stripe is down')
      return {
        ava: { stripeCustomerId: people.ava.stripeCustomerId ?? 'cus_ava', card: card('ava') },
        ben: { stripeCustomerId: people.ben.stripeCustomerId ?? 'cus_ben', card: card('ben') },
        seedChargeId: `pi_seed_${++charges}`,
      }
    },
  }
})

// Wednesday Dec 16, 2026, 10:00 AM Mountain (MST). With 30 minutes, T is
// 10:30 AM: Day 7 is Dec 23, the start is Oct 23 (MDT), round 1 is Nov 23,
// round 3 is Jan 23, 2027.
const RESET_AT = Date.parse('2026-12-16T17:00:00Z')
const T = Date.parse('2026-12-16T17:30:00Z')
const DAY7_AT_T = Date.parse('2026-12-23T17:30:00Z')
const START = Date.parse('2026-10-23T16:30:00Z')
const ROUND1_DUE = Date.parse('2026-11-23T17:30:00Z')
const ROUND3_DUE = Date.parse('2027-01-23T17:30:00Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(RESET_AT)
})
afterEach(() => {
  vi.useRealTimers()
  stripeFake.fails = false
})

type T = TestConvex<typeof schema>

async function firstSeed() {
  const t = convexTest(schema, modules)
  presenceTest.register(t)
  await t.action(internal.demoActions.seedFirstRun, { minutes: 30 })
  return t
}

async function seededUsers(t: T) {
  return await t.run(async (ctx) => {
    const byKey = async (key: 'ava' | 'ben' | 'casey') => {
      const user = await ctx.db
        .query('users')
        .withIndex('by_seedKey', (q) => q.eq('seedKey', key))
        .unique()
      return user!
    }
    return { ava: await byKey('ava'), ben: await byKey('ben'), casey: await byKey('casey') }
  })
}

// A logged-in caller: Convex Auth reads "userId|sessionId" from the token subject.
async function loggedIn(t: T, userId: Id<'users'>) {
  const sessionId = await t.run(async (ctx) =>
    ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 86_400_000 }),
  )
  return { as: t.withIdentity({ subject: `${userId}|${sessionId}` }), sessionId }
}

// Sela signs up during the demo: a login, a session, a wallet and a group invite.
async function addSela(t: T) {
  return await t.run(async (ctx) => {
    const sela = await ctx.db.insert('users', { name: 'Sela', email: 'sela@example.com' })
    await ctx.db.insert('authAccounts', { userId: sela, provider: 'password', providerAccountId: 'sela@example.com', secret: 'x' })
    const sessionId = await ctx.db.insert('authSessions', { userId: sela, expirationTime: Date.now() + 86_400_000 })
    await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: Date.now() + 86_400_000 })
    await ctx.db.insert('wallets', { userId: sela, balanceCents: 0 })
    const group = await ctx.db.query('groups').first()
    await ctx.db.insert('pendingInvites', { userId: sela, groupId: group!._id, enteredAt: Date.now() })
    return sela
  })
}

// Everything the seed writes, read straight from the database.
async function familySavings(t: T) {
  return await t.run(async (ctx) => {
    const groups = await ctx.db.query('groups').collect()
    const group = groups.find((g) => g.name === 'Family Savings')!
    const rounds = await ctx.db
      .query('rounds')
      .withIndex('by_group_number', (q) => q.eq('groupId', group._id))
      .collect()
    const contributionsOf = async (roundId: Id<'rounds'>) =>
      await ctx.db
        .query('contributions')
        .withIndex('by_round', (q) => q.eq('roundId', roundId))
        .collect()
    return {
      groups,
      group,
      rounds,
      contributions: await Promise.all(rounds.map((r) => contributionsOf(r._id))),
      memberships: await ctx.db.query('memberships').collect(),
      deposits: await ctx.db.query('securityDeposits').collect(),
      entries: await ctx.db.query('moneyEntries').collect(),
      debts: await ctx.db.query('debts').collect(),
      requests: await ctx.db.query('payoutRequests').collect(),
      votes: await ctx.db.query('votes').collect(),
      history: await ctx.db.query('groupHistory').collect(),
      wallets: await ctx.db.query('wallets').collect(),
      savedCards: await ctx.db.query('savedCards').collect(),
      clock: await ctx.db.query('appClock').collect(),
    }
  })
}

describe('seed accounts', () => {
  test('Ava and Ben log in with the password moneypot; only Ava is admin; Casey has no login', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    expect(ava).toMatchObject({ name: 'Ava', email: 'ava@example.com', isAdmin: true })
    expect(ben).toMatchObject({ name: 'Ben', email: 'ben@example.com' })
    expect(ben.isAdmin).toBeUndefined()
    expect(casey.name).toBe('Casey')
    expect(casey.email).toBeUndefined()

    const accounts = await t.run(async (ctx) => ctx.db.query('authAccounts').collect())
    expect(accounts.map((a) => [a.providerAccountId, a.userId]).sort()).toEqual(
      [
        ['ava@example.com', ava._id],
        ['ben@example.com', ben._id],
      ].sort(),
    )
    // The password is stored only as a hash.
    for (const account of accounts) expect(account.secret).not.toContain('moneypot')
  })

  test('SR3 (Onboarding Tour): no seeded account has a pending tour, after the first seed or a Reset Demo', async () => {
    const t = await firstSeed()
    const nonePending = async () => {
      const users = Object.values(await seededUsers(t))
      for (const user of users) expect(user.tourPending).toBeUndefined()
    }
    await nonePending()
    const { ava } = await seededUsers(t)
    // Even if a pending tour were left on Ava, a reset clears it.
    await t.run(async (ctx) => ctx.db.patch('users', ava._id, { tourPending: true }))
    const { as } = await loggedIn(t, ava._id)
    await as.action(api.demoActions.resetDemo, { minutes: 30 })
    await nonePending()
  })

  test('Ava and Ben each have exactly one saved card, the 0077 card; Casey has none', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    // A 0341 card added for testing is gone after a reset.
    await t.run(async (ctx) => {
      await ctx.db.insert('savedCards', { userId: ava._id, stripePaymentMethodId: 'pm_0341', brand: 'visa', last4: '0341' })
    })
    const { as } = await loggedIn(t, ava._id)
    await as.action(api.demoActions.resetDemo, { minutes: 30 })

    const { savedCards } = await familySavings(t)
    expect(savedCards.filter((c) => c.userId === ava._id)).toMatchObject([{ last4: '0077', brand: 'visa' }])
    expect(savedCards.filter((c) => c.userId === ben._id)).toMatchObject([{ last4: '0077', brand: 'visa' }])
    expect(savedCards.filter((c) => c.userId === casey._id)).toEqual([])
    // Their Stripe customers are kept across resets.
    const after = await seededUsers(t)
    expect(after.ava.stripeCustomerId).toBe('cus_ava')
    expect(after.ben.stripeCustomerId).toBe('cus_ben')
  })
})

describe('seed wallets', () => {
  test('Ava $0, Ben $150, Casey $100', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    const { wallets } = await familySavings(t)
    const balance = (id: Id<'users'>) => wallets.find((w) => w.userId === id)?.balanceCents
    expect(balance(ava._id)).toBe(0)
    expect(balance(ben._id)).toBe(15_000)
    expect(balance(casey._id)).toBe(10_000)
    expect(wallets).toHaveLength(3)
  })

  test("each wallet adds up from its money entries (Starting balance: Ben +$150, Casey −$50)", async () => {
    const t = await firstSeed()
    const users = await seededUsers(t)
    const { wallets, entries } = await familySavings(t)
    for (const user of Object.values(users)) {
      const into = entries
        .filter((e) => e.toKind === 'wallet' && e.toUserId === user._id)
        .reduce((sum, e) => sum + e.amountCents, 0)
      const outOf = entries
        .filter((e) => e.fromKind === 'wallet' && e.fromUserId === user._id)
        .reduce((sum, e) => sum + e.amountCents, 0)
      expect(into - outOf).toBe(wallets.find((w) => w.userId === user._id)!.balanceCents)
    }
    const starting = entries.filter((e) => e.kind === 'startingBalance')
    expect(starting).toHaveLength(2)
    expect(starting).toContainEqual(
      expect.objectContaining({ amountCents: 15_000, fromKind: 'seed', toKind: 'wallet', toUserId: users.ben._id }),
    )
    expect(starting).toContainEqual(
      expect.objectContaining({ amountCents: 5_000, fromKind: 'wallet', fromUserId: users.casey._id, toKind: 'seed' }),
    )
  })
})

describe('Family Savings', () => {
  test('monthly, $50, 3 members, Active, organizer Ava', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    const { groups, group, memberships } = await familySavings(t)
    expect(groups).toHaveLength(1)
    expect(group).toMatchObject({
      frequency: 'monthly',
      contributionCents: 5_000,
      memberCount: 3,
      status: 'active',
      organizerId: ava._id,
      balanceCents: 0,
      startedAt: START,
    })
    expect(memberships.map((m) => m.userId).sort()).toEqual([ava._id, ben._id, casey._id].sort())
  })

  test('3 rounds: round 1 at start + 1 month, round 2 on Day 7 at T, round 3 at start + 3 months', async () => {
    const t = await firstSeed()
    const { rounds } = await familySavings(t)
    expect(rounds.map((r) => [r.number, r.dueAt])).toEqual([
      [1, ROUND1_DUE],
      [2, DAY7_AT_T],
      [3, ROUND3_DUE],
    ])
  })

  test('round 1: Ava Missed and covered, Ben and Casey Paid, recipient Casey, pot $150', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    const { rounds, contributions, entries, group } = await familySavings(t)
    expect(rounds[0]).toMatchObject({ recipientId: casey._id, potCents: 15_000, processedAt: ROUND1_DUE })
    const byUser = (id: Id<'users'>) => contributions[0].find((c) => c.userId === id)
    expect(contributions[0]).toHaveLength(3)
    expect(byUser(ava._id)).toMatchObject({ status: 'missed', coveredByDeposit: true })
    expect(byUser(ben._id)).toMatchObject({ status: 'paid', source: 'card' })
    expect(byUser(casey._id)).toMatchObject({ status: 'paid', source: 'card' })

    // Group ledger: 3 security deposits, 2 card contributions, Ava's
    // contribution paid from her security deposit, and the $150 pot to Casey.
    const ledger = entries.filter((e) => e.groupId === group._id)
    expect(ledger.map((e) => e.kind).sort()).toEqual(
      ['securityDeposit', 'securityDeposit', 'securityDeposit', 'contribution', 'contribution', 'contributionFromDeposit', 'pot'].sort(),
    )
    expect(ledger.find((e) => e.kind === 'contributionFromDeposit')).toMatchObject({ fromUserId: ava._id, amountCents: 5_000 })
    expect(ledger.find((e) => e.kind === 'pot')).toMatchObject({ toKind: 'wallet', toUserId: casey._id, amountCents: 15_000 })

    // On screen, the three contributions show round 1.
    const { as } = await loggedIn(t, ava._id)
    const page = (await as.query(api.groups.page, { groupId: group._id }))!
    expect(page.ledger.filter((e) => e.round !== null).map((e) => [e.kind, e.name, e.round]).sort()).toEqual([
      ['contribution', 'Ben', 1],
      ['contribution', 'Casey', 1],
      ['contributionFromDeposit', 'Ava', 1],
    ])
  })

  test('round 2 is the current round, due Day 7 at T, with Ava, Ben and Casey all Unpaid; round 3 has no contributions yet', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    const { rounds, contributions } = await familySavings(t)
    const current = rounds.filter((r) => r.processedAt === undefined).sort((a, b) => a.number - b.number)[0]
    expect(current.number).toBe(2)
    expect(current.dueAt).toBe(DAY7_AT_T)
    expect(contributions[1].map((c) => [c.userId, c.status]).sort()).toEqual(
      [
        [ava._id, 'unpaid'],
        [ben._id, 'unpaid'],
        [casey._id, 'unpaid'],
      ].sort(),
    )
    expect(contributions[2]).toEqual([])
  })

  test("security deposits: Ava's Used for her round 1 contribution; Ben's and Casey's Unused", async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    const { deposits, contributions } = await familySavings(t)
    const byUser = (id: Id<'users'>) => deposits.find((d) => d.userId === id)
    expect(deposits).toHaveLength(3)
    const avaRound1 = contributions[0].find((c) => c.userId === ava._id)!
    expect(byUser(ava._id)).toMatchObject({ state: 'used', amountCents: 5_000, usedForContributionId: avaRound1._id })
    expect(byUser(ben._id)).toMatchObject({ state: 'unused', amountCents: 5_000 })
    expect(byUser(casey._id)).toMatchObject({ state: 'unused', amountCents: 5_000 })
  })

  test('no debts, so no one is Frozen', async () => {
    const t = await firstSeed()
    const { debts } = await familySavings(t)
    expect(debts).toEqual([])
  })

  test("Ben's Open payout request for round 2 has exactly one vote: Casey's yes", async () => {
    const t = await firstSeed()
    const { ben, casey } = await seededUsers(t)
    const { requests, votes, rounds } = await familySavings(t)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ requesterId: ben._id, roundId: rounds[1]._id, state: 'open' })
    expect(requests[0].reason.trim().length).toBeGreaterThan(0)
    expect(votes).toHaveLength(1)
    expect(votes[0]).toMatchObject({ requestId: requests[0]._id, voterId: casey._id, vote: 'yes' })
  })

  test('autopay: Casey on from her wallet; Ava and Ben off', async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    const { memberships } = await familySavings(t)
    const byUser = (id: Id<'users'>) => memberships.find((m) => m.userId === id)
    expect(byUser(casey._id)).toMatchObject({ autopayOn: true, autopaySource: 'wallet' })
    expect(byUser(ava._id)).toMatchObject({ autopayOn: false })
    expect(byUser(ben._id)).toMatchObject({ autopayOn: false })
  })

  test("SR1 (Autopay): Casey's wallet autopay pays her round 2 contribution at Day 7 at T", async () => {
    const t = await firstSeed()
    const { casey } = await seededUsers(t)
    vi.setSystemTime(DAY7_AT_T)
    await t.mutation(internal.events.runJob, {})
    const { rounds, contributions, entries, wallets } = await familySavings(t)
    expect(rounds[1].processedAt).toBe(DAY7_AT_T)
    expect(contributions[1].find((c) => c.userId === casey._id)).toMatchObject({
      status: 'paid',
      source: 'wallet',
      autopay: true,
      paidAt: DAY7_AT_T,
    })
    expect(entries.filter((e) => e.fromUserId === casey._id && e.roundId === rounds[1]._id)).toMatchObject([
      { kind: 'contribution', amountCents: 5_000, fromKind: 'wallet', toKind: 'group', autopay: true, at: DAY7_AT_T },
    ])
    // $100 → $50, unless the draw picked her... it can't: she received round 1.
    expect(wallets.find((w) => w.userId === casey._id)!.balanceCents).toBe(5_000)
  })

  test("SR2 (Payout Requests): Ben's seeded request is approved at Day 7 at T, and he receives the pot", async () => {
    const t = await firstSeed()
    const { ava, ben, casey } = await seededUsers(t)
    vi.setSystemTime(DAY7_AT_T)
    await t.mutation(internal.events.runJob, {})
    const { rounds, requests, debts, entries, wallets } = await familySavings(t)
    // Casey's yes, no other votes: 1–0.
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ requesterId: ben._id, state: 'approved', closedAt: DAY7_AT_T })
    // Ben's own Missed contribution uses no security deposit and records no
    // debt. Ava's security deposit is already Used, so hers is a $50 debt to
    // Ben. The pot is Casey's $50 autopay contribution.
    expect(rounds[1]).toMatchObject({ recipientId: ben._id, chosenBy: 'request', potCents: 5_000 })
    expect(debts).toMatchObject([{ debtorId: ava._id, creditorId: ben._id, amountCents: 5_000 }])
    const balance = (id: Id<'users'>) => wallets.find((w) => w.userId === id)!.balanceCents
    expect(balance(ben._id)).toBe(20_000)
    expect(balance(casey._id)).toBe(5_000)
    expect(balance(ava._id)).toBe(0)
    // Each wallet equals the sum of its money entries.
    for (const wallet of wallets) {
      const sum = entries.reduce(
        (total, e) =>
          total +
          (e.toKind === 'wallet' && e.toUserId === wallet.userId ? e.amountCents : 0) -
          (e.fromKind === 'wallet' && e.fromUserId === wallet.userId ? e.amountCents : 0),
        0,
      )
      expect(wallet.balanceCents).toBe(sum)
    }
  })

  test('group history: 3 joins, the start and the round 1 announcement', async () => {
    const t = await firstSeed()
    const { casey } = await seededUsers(t)
    const { history } = await familySavings(t)
    expect(history.map((h) => h.kind).sort()).toEqual(['announcement', 'join', 'join', 'join', 'start'])
    expect(history.find((h) => h.kind === 'announcement')).toMatchObject({ userId: casey._id })
  })
})

describe('clock', () => {
  test('a reset sets the offset to zero, the deadline clock time to T and saves the charge ID', async () => {
    const t = await firstSeed()
    const { ava } = await seededUsers(t)
    const firstChargeId = await t.run(async (ctx) => {
      const clock = await ctx.db.query('appClock').unique()
      await ctx.db.patch('appClock', clock!._id, { offsetMs: 9 * 86_400_000 })
      return clock!.seedChargeId
    })
    const { as } = await loggedIn(t, ava._id)
    const result = await as.action(api.demoActions.resetDemo, { minutes: 30 })

    expect(result.tAt).toBe(T)
    const { clock } = await familySavings(t)
    expect(clock).toHaveLength(1)
    expect(clock[0]).toMatchObject({
      offsetMs: 0,
      tAt: T,
      deadlineMinuteOfDay: mountainMinuteOfDay(T),
    })
    // Every seed run makes a new $250 charge.
    expect(clock[0].seedChargeId).toMatch(/^pi_seed_/)
    expect(clock[0].seedChargeId).not.toBe(firstChargeId)
    expect(clock[0].deadlineMinuteOfDay).toBe(10 * 60 + 30)
    // convex-test moves the server clock on by a millisecond or so.
    expect(Math.abs(clock[0].lastResetAt! - RESET_AT)).toBeLessThan(1_000)
  })

  test('T is rounded to the nearest whole minute', async () => {
    vi.setSystemTime(RESET_AT + 20_000)
    const early = await familySavings(await firstSeed())
    expect(early.clock[0].tAt).toBe(T)
    vi.setSystemTime(RESET_AT + 40_000)
    const late = await familySavings(await firstSeed())
    expect(late.clock[0].tAt).toBe(T + 60_000)
  })
})

describe('Reset Demo', () => {
  test('deletes accounts made during the demo and keeps Ava, Ben and their sessions', async () => {
    const t = await firstSeed()
    const before = await seededUsers(t)
    const { as, sessionId: avaSession } = await loggedIn(t, before.ava._id)
    const { sessionId: benSession } = await loggedIn(t, before.ben._id)
    const sela = await addSela(t)

    await as.action(api.demoActions.resetDemo, { minutes: 30 })

    const after = await seededUsers(t)
    expect(after.ava._id).toBe(before.ava._id)
    expect(after.ben._id).toBe(before.ben._id)
    expect(after.casey._id).toBe(before.casey._id)
    const left = await t.run(async (ctx) => ({
      users: await ctx.db.query('users').collect(),
      accounts: await ctx.db.query('authAccounts').collect(),
      sessions: await ctx.db.query('authSessions').collect(),
      tokens: await ctx.db.query('authRefreshTokens').collect(),
      invites: await ctx.db.query('pendingInvites').collect(),
      wallets: await ctx.db.query('wallets').collect(),
    }))
    expect(left.users).toHaveLength(3)
    expect(left.users.some((u) => u._id === sela)).toBe(false)
    expect(left.accounts.some((a) => a.userId === sela)).toBe(false)
    expect(left.sessions.map((s) => s._id).sort()).toEqual([avaSession, benSession].sort())
    expect(left.tokens).toEqual([])
    expect(left.invites).toEqual([])
    expect(left.wallets.some((w) => w.userId === sela)).toBe(false)
  })

  test("a deleted account's browser gets no user, so the app signs it out", async () => {
    const t = await firstSeed()
    const { ava } = await seededUsers(t)
    const { as } = await loggedIn(t, ava._id)
    const { as: asSela } = await loggedIn(t, await addSela(t))
    expect(await asSela.query(api.users.me)).toMatchObject({ name: 'Sela' })

    await as.action(api.demoActions.resetDemo, { minutes: 30 })

    expect(await asSela.query(api.users.me)).toBeNull()
    expect(await as.query(api.users.me)).toMatchObject({ name: 'Ava' })
  })

  test('a Stripe failure is reported and logged, and no MoneyPot data changes', async () => {
    const t = await firstSeed()
    const { ava } = await seededUsers(t)
    const { as } = await loggedIn(t, ava._id)
    const sela = await addSela(t)
    const before = await familySavings(t)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    stripeFake.fails = true

    await expect(as.action(api.demoActions.resetDemo, { minutes: 5 })).rejects.toThrow(/STRIPE_FAILED/)

    expect(log.mock.calls.flat().map(String).join(' ')).toContain('Stripe is down')
    log.mockRestore()
    expect(await familySavings(t)).toEqual(before)
    expect(await t.run(async (ctx) => ctx.db.get('users', sela))).not.toBeNull()
  })

  test('resetting twice gives the same data, with no duplicates', async () => {
    const t = await firstSeed()
    const { ava } = await seededUsers(t)
    const count = async () =>
      await t.run(async (ctx) => {
        const counts: Record<string, number> = {}
        for (const table of [
          'users',
          'savedCards',
          'groups',
          'memberships',
          'rounds',
          'contributions',
          'securityDeposits',
          'wallets',
          'moneyEntries',
          'debts',
          'groupHistory',
          'payoutRequests',
          'votes',
          'appClock',
        ] as const) {
          counts[table] = (await ctx.db.query(table).collect()).length
        }
        return counts
      })
    const first = await count()
    const { as } = await loggedIn(t, ava._id)
    await as.action(api.demoActions.resetDemo, { minutes: 30 })
    await as.action(api.demoActions.resetDemo, { minutes: 30 })
    expect(await count()).toEqual(first)
    const { wallets } = await familySavings(t)
    expect(wallets.map((w) => w.balanceCents).sort((a, b) => a - b)).toEqual([0, 10_000, 15_000])
  })

  test('cancels the scheduled job left from before the reset', async () => {
    const t = await firstSeed()
    const { ava, ben } = await seededUsers(t)
    const { as: asBen } = await loggedIn(t, ben._id)
    await asBen.mutation(api.groups.createWithWallet, {
      details: { name: 'Before the reset', contributionCents: 5_000, frequency: 'weekly', memberCount: 3 },
    })
    const jobStates = async () =>
      await t.run(async (ctx) => (await ctx.db.system.query('_scheduled_functions').collect()).map((j) => j.state.kind))
    expect(await jobStates()).toEqual(['pending'])

    const { as } = await loggedIn(t, ava._id)
    await as.action(api.demoActions.resetDemo, { minutes: 30 })

    // The first seed's reminder job and Ben's group are gone. The one job
    // left waits for the new round 2's reminder, 2 days before Day 7.
    const states = await jobStates()
    expect(states.filter((s) => s === 'pending')).toHaveLength(1)
    const jobs = await t.run(async (ctx) => ctx.db.query('scheduledJob').collect())
    expect(jobs.map((j) => j.runAt)).toEqual([DAY7_AT_T - 2 * 86_400_000])
  })

  test('is refused for Ben and for a logged-out caller', async () => {
    const t = await firstSeed()
    const { ben } = await seededUsers(t)
    const { as } = await loggedIn(t, ben._id)
    await expect(as.action(api.demoActions.resetDemo, { minutes: 30 })).rejects.toThrow(/NOT_ADMIN/)
    await expect(t.action(api.demoActions.resetDemo, { minutes: 30 })).rejects.toThrow(/NOT_SIGNED_IN/)
  })

  test('minutes must be a whole number from 1 to 1440', async () => {
    const t = await firstSeed()
    const { ava } = await seededUsers(t)
    const { as } = await loggedIn(t, ava._id)
    for (const minutes of [0, -5, 1441, 2.5]) {
      await expect(as.action(api.demoActions.resetDemo, { minutes })).rejects.toThrow(/MINUTES_INVALID/)
    }
    await expect(as.action(api.demoActions.resetDemo, { minutes: 1 })).resolves.toBeDefined()
    await expect(as.action(api.demoActions.resetDemo, { minutes: 1440 })).resolves.toBeDefined()
  })

  test('the first-run seed refuses once a seed has finished', async () => {
    const t = await firstSeed()
    await expect(t.action(internal.demoActions.seedFirstRun, { minutes: 30 })).rejects.toThrow(/ALREADY_SEEDED/)
  })
})

// Signing up issues a login token, so Convex Auth needs a signing key. The
// test makes a throwaway one; real keys live only in Convex env variables.
async function useThrowawaySigningKey() {
  const keys = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey))
  const base64 = btoa(String.fromCharCode(...pkcs8))
  vi.stubEnv('JWT_PRIVATE_KEY', `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----`)
  vi.stubEnv('CONVEX_SITE_URL', 'https://test.example')
}

describe('sign-up', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('a new account gets a $0 wallet', async () => {
    await useThrowawaySigningKey()
    const t = convexTest(schema, modules)
    await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'signUp', name: 'Sela', email: 'Sela@Example.com', password: 'moneypot' },
    })
    const result = await t.run(async (ctx) => ({
      users: await ctx.db.query('users').collect(),
      wallets: await ctx.db.query('wallets').collect(),
    }))
    expect(result.users).toMatchObject([{ name: 'Sela', email: 'sela@example.com' }])
    expect(result.wallets).toMatchObject([{ userId: result.users[0]._id, balanceCents: 0 }])
  })
  const signUpAs = async (t: T, name: string) =>
    await t.action(api.auth.signIn, {
      provider: 'password',
      params: { flow: 'signUp', name, email: 'sela@example.com', password: 'moneypot' },
    })
  const userNames = async (t: T) =>
    await t.run(async (ctx) => (await ctx.db.query('users').collect()).map((u) => u.name))

  test.each([
    ['blank', ''],
    ['spaces-only', '     '],
    ['51-character', 'a'.repeat(51)],
  ])('a %s name is rejected and no account is made', async (_label, name) => {
    await useThrowawaySigningKey()
    const t = convexTest(schema, modules)
    await expect(signUpAs(t, name)).rejects.toThrow(/NAME_INVALID/)
    expect(await userNames(t)).toEqual([])
  })

  test.each([
    ['1-character', 'a'],
    ['50-character', 'a'.repeat(50)],
  ])('a %s name is accepted', async (_label, name) => {
    await useThrowawaySigningKey()
    const t = convexTest(schema, modules)
    await signUpAs(t, name)
    expect(await userNames(t)).toEqual([name])
  })
})

describe('SR6 (Announcement Room)', () => {
  test("Family Savings round 2's room opens 10 minutes before Day 7 at T; Advance Time opens it, and Reset Demo clears it", async () => {
    const t = await firstSeed()
    const { ava, ben } = await seededUsers(t)
    const round2 = async () => (await familySavings(t)).rounds[1]
    const roomTimes = async () => {
      const { roomOpensAt, roomClosesAt } = await round2()
      return [roomOpensAt, roomClosesAt]
    }
    expect(await roomTimes()).toEqual([DAY7_AT_T - ROOM_MS, undefined])

    const avaIn = await loggedIn(t, ava._id)
    const benIn = await loggedIn(t, ben._id)
    await avaIn.as.mutation(api.demo.advanceTime, { to: DAY7_AT_T - 45_000 })
    const { _id: openRoundId, groupId } = await round2()
    await benIn.as.mutation(api.rooms.heartbeat, { groupId, sessionId: 'phone', interval: 10_000 })
    await benIn.as.mutation(api.rooms.send, { groupId, text: 'Fingers crossed' })
    expect(await avaIn.as.query(api.rooms.room, { groupId })).toMatchObject({ dueAt: DAY7_AT_T, closesAt: DAY7_AT_T + ROOM_MS })
    expect(await avaIn.as.query(api.rooms.messages, { groupId })).toHaveLength(2)

    await avaIn.as.action(api.demoActions.resetDemo, { minutes: 30 })
    expect(await t.run(async (ctx) => ctx.db.query('roomMessages').collect())).toEqual([])
    expect(await t.run(async (ctx) => presence.listRoom(ctx, openRoundId))).toEqual([])
    const { notifications } = await t.run(async (ctx) => ({ notifications: await ctx.db.query('notifications').collect() }))
    expect(notifications.filter((n) => n.kind === 'roomOpened')).toEqual([])
    expect(await roomTimes()).toEqual([DAY7_AT_T - ROOM_MS, undefined])
  })
})
