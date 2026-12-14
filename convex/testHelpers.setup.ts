// Shared test setup. Convex doesn't deploy files with two dots in the name.
import { convexTest, type TestConvex } from 'convex-test'
import { expect } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { payByCard, deliver } from './fakeStripe.setup'
import type { GroupDetails } from './lib/groupRules'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

export type T = TestConvex<typeof schema>
export const newTest = (): T => convexTest(schema, modules)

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
