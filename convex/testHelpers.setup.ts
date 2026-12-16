// Shared test setup. Convex doesn't deploy files with two dots in the name.
import presenceTest from '@convex-dev/presence/test'
import { convexTest, type TestConvex } from 'convex-test'
import { afterEach, expect, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { payByCard, deliver } from './fakeStripe.setup'
import type { GroupDetails } from './lib/groupRules'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

export type T = TestConvex<typeof schema>
const tests: T[] = []
export function newTest(): T {
  const t: T = convexTest(schema, modules)
  // SR6 (Announcement Room): the joined list's component.
  presenceTest.register(t)
  tests.push(t)
  return t
}

// Every test that uses these helpers ends with every wallet equal to the sum
// of its money entries.
afterEach(async () => {
  for (const t of tests.splice(0)) await expectWalletsAddUp(t)
})

/** A logged-in user. Their wallet's money has a Starting balance entry. */
export async function addUser(t: T, name: string, walletCents = 0) {
  const { userId, sessionId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { name, email: `${name.toLowerCase()}@example.com` })
    await ctx.db.insert('wallets', { userId, balanceCents: walletCents })
    if (walletCents > 0) {
      await ctx.db.insert('moneyEntries', {
        kind: 'startingBalance',
        amountCents: walletCents,
        at: Date.now(),
        fromKind: 'seed',
        toKind: 'wallet',
        toUserId: userId,
      })
    }
    // Long enough for tests that move weeks ahead.
    const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 400 * 86_400_000 })
    return { userId, sessionId }
  })
  return { userId, name, as: t.withIdentity({ subject: `${userId}|${sessionId}` }) }
}
export type TestUser = Awaited<ReturnType<typeof addUser>>

export const DEMO_GROUP: GroupDetails = {
  name: 'Demo Group',
  contributionCents: 5_000,
  frequency: 'weekly',
  memberCount: 3,
}
export const details = (changes: Partial<GroupDetails> = {}): GroupDetails => ({ ...DEMO_GROUP, ...changes })

export async function walletOf(t: T, user: TestUser) {
  return await t.run(async (ctx) => {
    const wallet = await ctx.db
      .query('wallets')
      .withIndex('by_user', (q) => q.eq('userId', user.userId))
      .unique()
    return wallet!.balanceCents
  })
}

/** Every row of every table the tests look at. */
export async function readAll(t: T) {
  return await t.run(async (ctx) => ({
    groups: await ctx.db.query('groups').collect(),
    memberships: await ctx.db.query('memberships').collect(),
    deposits: await ctx.db.query('securityDeposits').collect(),
    entries: await ctx.db.query('moneyEntries').collect(),
    wallets: await ctx.db.query('wallets').collect(),
    history: await ctx.db.query('groupHistory').collect(),
    rounds: await ctx.db.query('rounds').collect(),
    contributions: await ctx.db.query('contributions').collect(),
    debts: await ctx.db.query('debts').collect(),
    invites: await ctx.db.query('pendingInvites').collect(),
    notifications: await ctx.db.query('notifications').collect(),
    cardPayments: await ctx.db.query('cardPayments').collect(),
    savedCards: await ctx.db.query('savedCards').collect(),
    stripeEvents: await ctx.db.query('stripeEvents').collect(),
  }))
}

/** Every wallet equals the sum of its money entries. */
export async function expectWalletsAddUp(t: T) {
  const { wallets, entries } = await readAll(t)
  for (const wallet of wallets) {
    let sum = 0
    for (const entry of entries) {
      if (entry.toKind === 'wallet' && entry.toUserId === wallet.userId) sum += entry.amountCents
      if (entry.fromKind === 'wallet' && entry.fromUserId === wallet.userId) sum -= entry.amountCents
    }
    expect(wallet.balanceCents).toBe(sum)
  }
}

export async function paymentIntentOf(t: T, cardPaymentId: Id<'cardPayments'>) {
  return await t.run(async (ctx) => (await ctx.db.get('cardPayments', cardPaymentId))!.stripePaymentIntentId)
}

/** Opens, pays and records a new group's security deposit by card. */
export async function createByCard(t: T, user: TestUser, changes: Partial<GroupDetails> = {}, options = {}) {
  const { cardPaymentId } = await user.as.action(api.paymentsActions.openCreate, { details: details(changes) })
  const paymentIntentId = await paymentIntentOf(t, cardPaymentId)
  payByCard(paymentIntentId, options)
  expect(await deliver(t, paymentIntentId)).toBe(200)
  const payment = await user.as.query(api.payments.status, { cardPaymentId })
  return { cardPaymentId, paymentIntentId, groupId: payment!.groupId!, outcome: payment!.outcome }
}

/** A Joining group the organizer paid for from their wallet. */
export async function createByWallet(user: TestUser, changes: Partial<GroupDetails> = {}) {
  const groupId = await user.as.mutation(api.groups.createWithWallet, { details: details(changes) })
  const page = await user.as.query(api.groups.page, { groupId })
  return { groupId, code: page!.inviteCode! }
}

export const enterCode = (user: TestUser, code: string) => user.as.mutation(api.invites.enterCode, { code })

export async function joinByWallet(user: TestUser, group: { groupId: Id<'groups'>; code: string }) {
  await enterCode(user, group.code)
  await user.as.mutation(api.invites.acceptWithWallet, { groupId: group.groupId })
}

/** Enters the code and opens the card payment, without paying yet. */
export async function openJoin(t: T, user: TestUser, group: { groupId: Id<'groups'>; code: string }) {
  await enterCode(user, group.code)
  const { cardPaymentId } = await user.as.action(api.paymentsActions.openJoin, { groupId: group.groupId })
  return { cardPaymentId, paymentIntentId: await paymentIntentOf(t, cardPaymentId) }
}

/** An Active group: the organizer and the others paid from their wallets. */
export async function startGroupOf(organizer: TestUser, others: TestUser[], changes: Partial<GroupDetails> = {}) {
  const group = await createByWallet(organizer, { memberCount: others.length + 1, ...changes })
  for (const user of others) await joinByWallet(user, group)
  return group.groupId
}

/** The user's contribution for the group's current round. */
export async function contributionOf(user: TestUser, groupId: Id<'groups'>) {
  const { groups } = await user.as.query(api.groups.listMine)
  return groups.find((g) => g.id === groupId)!.myContribution!
}

/** Opens the card payment for the user's contribution, without paying yet. */
export async function openContribution(t: T, user: TestUser, groupId: Id<'groups'>) {
  const { id: contributionId } = await contributionOf(user, groupId)
  const { cardPaymentId } = await user.as.action(api.paymentsActions.openContribution, { contributionId })
  return { contributionId, cardPaymentId, paymentIntentId: await paymentIntentOf(t, cardPaymentId) }
}

/** Runs the jobs scheduled to start right away. */
export async function finishJobs(t: T) {
  await new Promise((resolve) => setTimeout(resolve, 10))
  await t.finishInProgressScheduledFunctions()
}

export const pageOf = async (user: TestUser, groupId: Id<'groups'>) =>
  (await user.as.query(api.groups.page, { groupId }))!

export async function payFromWallet(user: TestUser, groupId: Id<'groups'>) {
  const { id: contributionId } = await contributionOf(user, groupId)
  await user.as.action(api.paymentsActions.payContributionFromWallet, { contributionId })
}

/**
 * Moves the clock to a moment and runs everything due by then, with the jobs
 * that start from it. Needs fake dates and real timers.
 */
export async function runDue(t: T, at: number) {
  vi.setSystemTime(at)
  await t.mutation(internal.events.runJob, {})
  await drain(t)
}

/** Waits for every job that's due or running. */
export async function drain(t: T) {
  for (let i = 0; i < 200; i++) {
    await finishJobs(t)
    const busy = await t.run(async (ctx) => {
      const jobs = await ctx.db.system.query('_scheduled_functions').collect()
      return jobs.some(
        ({ state, scheduledTime }) => state.kind === 'inProgress' || (state.kind === 'pending' && scheduledTime <= Date.now()),
      )
    })
    if (!busy) return
  }
  throw new Error('Jobs are still running')
}

/**
 * Decides the next random draws, in the order they happen: the place of the
 * member to pick, counting from 0, among how many are left.
 */
export function rigDraws(...picks: [place: number, of: number][]) {
  const random = vi.spyOn(Math, 'random')
  for (const [place, of] of picks) random.mockReturnValueOnce((place + 0.5) / of)
}
