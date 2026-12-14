// MH1 (Group Creation): the Testing criteria in SRS Section 4, and build
// check 7 (create) from build spec section 8.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import { charged, deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import type { GroupDetails } from './lib/groupRules'
import { DAY_MS } from './lib/time'
import {
  addUser,
  createByCard,
  details,
  expectWalletsAddUp,
  newTest,
  paymentIntentOf,
  readAll,
  walletOf,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

beforeEach(resetStripe)
afterEach(() => {
  vi.unstubAllEnvs()
})

// Rejected by wallet and by card: an error, no charge, no payment opened at
// Stripe, no group, and the wallet unchanged.
async function expectRejected(changes: Partial<GroupDetails>, code: string) {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 200_000)
  await expect(ava.as.mutation(api.groups.createWithWallet, { details: details(changes) })).rejects.toThrow(code)
  await expect(ava.as.action(api.paymentsActions.openCreate, { details: details(changes) })).rejects.toThrow(code)
  expect(stripeState.payments.size).toBe(0)
  expect(await walletOf(t, ava)).toBe(200_000)
  const { groups, deposits, cardPayments } = await readAll(t)
  expect([groups, deposits, cardPayments]).toEqual([[], [], []])
}

async function expectAccepted(changes: Partial<GroupDetails>) {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 200_000)
  const groupId = await ava.as.mutation(api.groups.createWithWallet, { details: details(changes) })
  const page = await ava.as.query(api.groups.page, { groupId })
  const expected = details(changes)
  expect(page).toMatchObject({ ...expected, fullPotCents: expected.contributionCents * expected.memberCount })
  expect(page!.myDeposit).toEqual({ amountCents: expected.contributionCents, state: 'unused' })
}

describe('group name: 1–40 characters', () => {
  test('a blank name is rejected', () => expectRejected({ name: '' }, 'GROUP_NAME_INVALID'))
  test('a spaces-only name is rejected', () => expectRejected({ name: '     ' }, 'GROUP_NAME_INVALID'))
  test('a 41-character name is rejected', () => expectRejected({ name: 'a'.repeat(41) }, 'GROUP_NAME_INVALID'))
  test('a 1-character name is accepted', () => expectAccepted({ name: 'a' }))
  test('a 40-character name is accepted', () => expectAccepted({ name: 'a'.repeat(40) }))
})

describe('contribution: $10–$1,000, whole dollars', () => {
  test('$10.50 is rejected (whole dollars)', () => expectRejected({ contributionCents: 1_050 }, 'CONTRIBUTION_INVALID'))
  test.each([
    ['$9', 900],
    ['$1,001', 100_100],
    ['$0', 0],
    ['−$50', -5_000],
    ['half a cent', 1_000.5],
  ])('%s is rejected', (_label, contributionCents) => expectRejected({ contributionCents }, 'CONTRIBUTION_INVALID'))
  test.each([
    ['$10', 1_000],
    ['$1,000', 100_000],
  ])('%s is accepted', (_label, contributionCents) => expectAccepted({ contributionCents }))
})

describe('member count: 2–80 weekly, 2–40 biweekly, 2–20 monthly', () => {
  const limits = [
    ['weekly', 80],
    ['biweekly', 40],
    ['monthly', 20],
  ] as const
  test.each(limits)('%s: 1 and one over the limit of %i are rejected', async (frequency, max) => {
    await expectRejected({ frequency, memberCount: 1 }, 'MEMBER_COUNT_INVALID')
    await expectRejected({ frequency, memberCount: max + 1 }, 'MEMBER_COUNT_INVALID')
  })
  test.each(limits)('%s: 2 and %i are accepted', async (frequency, max) => {
    await expectAccepted({ frequency, memberCount: 2 })
    await expectAccepted({ frequency, memberCount: max })
  })
  test('2.5 members is rejected', () => expectRejected({ memberCount: 2.5 }, 'MEMBER_COUNT_INVALID'))
})

describe('creating a group', () => {
  test('by card: Joining, full pot, invite code, ledger and the organizer as first member', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const { groupId, outcome } = await createByCard(t, ava)

    expect(outcome).toBe('created')
    const page = (await ava.as.query(api.groups.page, { groupId }))!
    expect(page).toMatchObject({
      name: 'Demo Group',
      status: 'joining',
      frequency: 'weekly',
      fullPotCents: 15_000,
      isOrganizer: true,
      myDeposit: { amountCents: 5_000, state: 'unused' },
    })
    expect(page.inviteCode).toMatch(/^[A-Z2-9]{6}$/)
    expect(page.members).toMatchObject([{ id: ava.userId, name: 'Ava', isOrganizer: true }])
    expect(page.ledger).toMatchObject([{ kind: 'securityDeposit', amountCents: 5_000, paidOut: false, name: 'Ava' }])
    // The organizer's join is the first event in group history.
    expect(page.history).toMatchObject([{ kind: 'join', name: 'Ava' }])
    expect(charged().map((p) => p.amount)).toEqual([5_000])
    expect(charged()[0].allowed_payment_method_types).toEqual(['card'])
    expect(await walletOf(t, ava)).toBe(0)
    await expectWalletsAddUp(t)
  })

  test('from the wallet: the wallet pays exactly one contribution, and no card is charged', async () => {
    const t = newTest()
    const ben = await addUser(t, 'Ben', 15_000)
    const groupId = await ben.as.mutation(api.groups.createWithWallet, { details: details() })
    expect(await walletOf(t, ben)).toBe(10_000)
    expect(stripeState.payments.size).toBe(0)
    const page = (await ben.as.query(api.groups.page, { groupId }))!
    expect(page.ledger).toMatchObject([{ kind: 'securityDeposit', amountCents: 5_000, name: 'Ben' }])
    await expectWalletsAddUp(t)
  })

  test('a wallet below the security deposit is refused, with nothing created', async () => {
    const t = newTest()
    const ben = await addUser(t, 'Ben', 4_999)
    await expect(ben.as.mutation(api.groups.createWithWallet, { details: details() })).rejects.toThrow('WALLET_TOO_LOW')
    expect(await walletOf(t, ben)).toBe(4_999)
    const { groups, memberships, deposits, history } = await readAll(t)
    expect([groups, memberships, deposits, history]).toEqual([[], [], [], []])
  })

  test('no group exists until the card payment is recorded', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const { cardPaymentId } = await ava.as.action(api.paymentsActions.openCreate, { details: details() })
    expect((await readAll(t)).groups).toEqual([])
    expect(await ava.as.query(api.payments.status, { cardPaymentId })).toMatchObject({ status: 'open' })

    const paymentIntentId = await paymentIntentOf(t, cardPaymentId)
    payByCard(paymentIntentId)
    expect((await readAll(t)).groups).toEqual([])
    await deliver(t, paymentIntentId)
    expect((await readAll(t)).groups).toHaveLength(1)
  })

  test('the name is saved without spaces around it, and cancelsAt is 14 days after creation', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 5_000)
    await ava.as.mutation(api.groups.createWithWallet, { details: details({ name: '  Demo Group  ' }) })
    const [group] = (await readAll(t)).groups
    expect(group.name).toBe('Demo Group')
    expect(group.cancelsAt - group.createdAt).toBe(14 * DAY_MS)
  })

  test('opening the same details again reuses the payment; changed details cancel the old one', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava')
    const open = (changes = {}) => ava.as.action(api.paymentsActions.openCreate, { details: details(changes) })
    const first = await open()
    expect((await open()).cardPaymentId).toBe(first.cardPaymentId)
    const changed = await open({ contributionCents: 6_000 })
    expect(changed.cardPaymentId).not.toBe(first.cardPaymentId)
    expect([...stripeState.payments.values()].map((p) => [p.amount, p.status])).toEqual([
      [5_000, 'canceled'],
      [6_000, 'requires_payment_method'],
    ])
    // One Stripe customer for the user, however many payments they open.
    expect(stripeState.customers).toHaveLength(1)
  })

  test('a logged-out caller is refused', async () => {
    const t = newTest()
    await expect(t.mutation(api.groups.createWithWallet, { details: details() })).rejects.toThrow('NOT_SIGNED_IN')
    await expect(t.action(api.paymentsActions.openCreate, { details: details() })).rejects.toThrow('NOT_SIGNED_IN')
  })
})

describe('who sees a group', () => {
  test('a non-member, a logged-out caller and a made-up ID get nothing', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 5_000)
    const ben = await addUser(t, 'Ben')
    const groupId = await ava.as.mutation(api.groups.createWithWallet, { details: details() })
    expect(await ben.as.query(api.groups.page, { groupId })).toBeNull()
    expect(await t.query(api.groups.page, { groupId })).toBeNull()
    expect(await ava.as.query(api.groups.page, { groupId: 'nonsense' })).toBeNull()
    expect((await ben.as.query(api.groups.listMine)).groups).toEqual([])
  })
})

describe('build check 7: create is refused at 5 groups', () => {
  test('a 6th group is refused by wallet and by card; Completed and Cancelled groups free a place', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 100_000)
    for (let i = 1; i <= 5; i++) {
      await ava.as.mutation(api.groups.createWithWallet, { details: details({ name: `Group ${i}` }) })
    }
    const sixth = { details: details({ name: 'Group 6' }) }
    await expect(ava.as.mutation(api.groups.createWithWallet, sixth)).rejects.toThrow('GROUP_LIMIT')
    await expect(ava.as.action(api.paymentsActions.openCreate, sixth)).rejects.toThrow('GROUP_LIMIT')
    expect(stripeState.payments.size).toBe(0)
    expect(await walletOf(t, ava)).toBe(75_000)
    expect((await ava.as.query(api.groups.listMine)).openCount).toBe(5)

    const { groups } = await readAll(t)
    for (const [group, status] of [
      [groups[0], 'completed'],
      [groups[1], 'cancelled'],
    ] as const) {
      await t.run(async (ctx) => ctx.db.patch('groups', group._id, { status }))
      await ava.as.mutation(api.groups.createWithWallet, sixth)
      await expect(ava.as.mutation(api.groups.createWithWallet, sixth)).rejects.toThrow('GROUP_LIMIT')
    }
  })
})
