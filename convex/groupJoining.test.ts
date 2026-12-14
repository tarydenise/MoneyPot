// MH2 (Group Joining): the Testing criteria in SRS Section 4, and build
// checks 6 and 7 (join) from build spec section 8.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import { charged, deliver, payByCard, resetStripe, stripeState } from './fakeStripe.setup'
import {
  addUser,
  createByWallet,
  enterCode,
  expectWalletsAddUp,
  finishJobs,
  joinByWallet,
  newTest,
  openJoin,
  readAll,
  walletOf,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

beforeEach(resetStripe)
afterEach(() => {
  vi.unstubAllEnvs()
})

// Ava's Joining group for 3 members, and Ben with $150 (the SRS Demo).
async function setup(changes = {}) {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 50_000)
  const ben = await addUser(t, 'Ben', 15_000)
  return { t, ava, ben, group: await createByWallet(ava, changes) }
}

describe('joining', () => {
  test("from the wallet: Ben's wallet goes $150 → $100 and he's in Ava's members list", async () => {
    const { t, ava, ben, group } = await setup()
    await enterCode(ben, group.code)
    expect((await ava.as.query(api.groups.page, { groupId: group.groupId }))!.members).toHaveLength(1)

    await ben.as.mutation(api.invites.acceptWithWallet, { groupId: group.groupId })

    expect(await walletOf(t, ben)).toBe(10_000)
    const page = (await ava.as.query(api.groups.page, { groupId: group.groupId }))!
    expect(page.status).toBe('joining')
    expect(page.members.map((m) => [m.name, m.isOrganizer])).toEqual([
      ['Ava', true],
      ['Ben', false],
    ])
    expect(page.ledger.map((e) => [e.kind, e.name, e.amountCents])).toEqual([
      ['securityDeposit', 'Ben', 5_000],
      ['securityDeposit', 'Ava', 5_000],
    ])
    // Each join is in group history.
    expect(page.history.map((e) => [e.kind, e.name])).toEqual([
      ['join', 'Ben'],
      ['join', 'Ava'],
    ])
    await expectWalletsAddUp(t)
  })

  test('by card: a member only after the payment is recorded', async () => {
    const { t, ben, group } = await setup()
    const { cardPaymentId, paymentIntentId } = await openJoin(t, ben, group)
    const isMember = async () => (await ben.as.query(api.groups.page, { groupId: group.groupId })) !== null
    expect(await isMember()).toBe(false)
    payByCard(paymentIntentId)
    expect(await isMember()).toBe(false)
    expect(await deliver(t, paymentIntentId)).toBe(200)
    expect(await isMember()).toBe(true)
    expect(await ben.as.query(api.payments.status, { cardPaymentId })).toEqual({
      status: 'succeeded',
      outcome: 'joined',
      groupId: group.groupId,
      amountCents: 5_000,
    })
    expect(charged().map((p) => p.amount)).toEqual([5_000])
    expect(await walletOf(t, ben)).toBe(15_000)
    await expectWalletsAddUp(t)
  })

  test('a wallet below the security deposit is refused, and the invite stays', async () => {
    const { t, group } = await setup()
    const casey = await addUser(t, 'Casey', 4_999)
    await expect(joinByWallet(casey, group)).rejects.toThrow('WALLET_TOO_LOW')
    expect(await walletOf(t, casey)).toBe(4_999)
    expect(await casey.as.query(api.invites.listMine)).toHaveLength(1)
    expect((await readAll(t)).memberships).toHaveLength(1)
  })

  test('each member gets only their own security deposit state', async () => {
    const { t, ava, ben, group } = await setup()
    await joinByWallet(ben, group)
    await t.run(async (ctx) => {
      const deposits = await ctx.db.query('securityDeposits').collect()
      await ctx.db.patch('securityDeposits', deposits.find((d) => d.userId === ben.userId)!._id, { state: 'used' })
    })
    const avaPage = await ava.as.query(api.groups.page, { groupId: group.groupId })
    const benPage = await ben.as.query(api.groups.page, { groupId: group.groupId })
    expect(avaPage!.myDeposit!.state).toBe('unused')
    expect(benPage!.myDeposit!.state).toBe('used')
    expect(JSON.stringify(avaPage)).not.toContain('"used"')
  })

  test('paying from the wallet cancels a card payment left open for the same group', async () => {
    const { t, ben, group } = await setup()
    const { paymentIntentId } = await openJoin(t, ben, group)
    await ben.as.mutation(api.invites.acceptWithWallet, { groupId: group.groupId })
    await finishJobs(t)
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect((await readAll(t)).cardPayments.map((p) => p.status)).toEqual(['cancelled'])
  })

  test('opening the card form twice keeps one payment', async () => {
    const { t, ben, group } = await setup()
    const first = await openJoin(t, ben, group)
    expect((await openJoin(t, ben, group)).cardPaymentId).toBe(first.cardPaymentId)
    expect(stripeState.payments.size).toBe(1)
  })
})

describe('invite codes', () => {
  test('a code works in lower case and with spaces around it, and shows the group details', async () => {
    const { ben, group } = await setup()
    expect(await enterCode(ben, ` ${group.code.toLowerCase()} `)).toEqual({ groupId: group.groupId, isMember: false })
    expect(await ben.as.query(api.invites.review, { groupId: group.groupId })).toEqual({
      groupId: group.groupId,
      name: 'Demo Group',
      organizerName: 'Ava',
      contributionCents: 5_000,
      frequency: 'weekly',
      memberCount: 3,
      joinedCount: 1,
      fullPotCents: 15_000,
      atGroupLimit: false,
    })
  })

  test.each(['active', 'cancelled', 'completed'] as const)(
    'the code of an %s group is rejected, with no charge',
    async (status) => {
      const { t, ben, group } = await setup()
      // Entered while the group was Joining, so a payment could be tried too.
      const casey = await addUser(t, 'Casey', 15_000)
      await enterCode(casey, group.code)
      await t.run(async (ctx) => ctx.db.patch('groups', group.groupId, { status }))

      await expect(enterCode(ben, group.code)).rejects.toThrow('INVITE_CODE_INVALID')
      const { groupId } = group
      await expect(casey.as.mutation(api.invites.acceptWithWallet, { groupId })).rejects.toThrow('GROUP_NOT_JOINING')
      await expect(casey.as.action(api.paymentsActions.openJoin, { groupId })).rejects.toThrow('GROUP_NOT_JOINING')
      expect(stripeState.payments.size).toBe(0)
      expect([await walletOf(t, ben), await walletOf(t, casey)]).toEqual([15_000, 15_000])
      expect((await readAll(t)).memberships).toHaveLength(1)
    },
  )

  test('an unknown code is rejected', async () => {
    const { ben } = await setup()
    await expect(enterCode(ben, 'NOPE22')).rejects.toThrow('INVITE_CODE_INVALID')
    await expect(enterCode(ben, '')).rejects.toThrow('INVITE_CODE_INVALID')
  })

  test('a member entering their own group code goes to the group, with no invite', async () => {
    const { t, ava, group } = await setup()
    expect(await enterCode(ava, group.code)).toEqual({ groupId: group.groupId, isMember: true })
    expect((await readAll(t)).invites).toEqual([])
  })

  test("without entering the code, a user can't see the details, join or open a payment", async () => {
    const { t, ben, group } = await setup()
    const { groupId } = group
    expect(await ben.as.query(api.invites.review, { groupId })).toBeNull()
    await expect(ben.as.mutation(api.invites.acceptWithWallet, { groupId })).rejects.toThrow('INVITE_GONE')
    await expect(ben.as.action(api.paymentsActions.openJoin, { groupId })).rejects.toThrow('INVITE_GONE')
    expect(await walletOf(t, ben)).toBe(15_000)
  })
})

describe('pending invites', () => {
  test('entered twice, it is listed once, with the organizer, contribution and frequency', async () => {
    const { ben, group } = await setup()
    await enterCode(ben, group.code)
    await enterCode(ben, group.code)
    expect(await ben.as.query(api.invites.listMine)).toEqual([
      { groupId: group.groupId, name: 'Demo Group', organizerName: 'Ava', contributionCents: 5_000, frequency: 'weekly' },
    ])
  })

  test('removed on accept', async () => {
    const { ben, group } = await setup()
    await joinByWallet(ben, group)
    expect(await ben.as.query(api.invites.listMine)).toEqual([])
  })

  test("removed for everyone when the group starts", async () => {
    const { t, ben, group } = await setup({ memberCount: 2 })
    const casey = await addUser(t, 'Casey', 15_000)
    await enterCode(casey, group.code)
    await joinByWallet(ben, group)
    expect((await readAll(t)).invites).toEqual([])
  })
})

describe('declining', () => {
  test('removes the invite, tells the organizer, and leaves group history and money alone', async () => {
    const { t, ava, ben, group } = await setup()
    const { paymentIntentId } = await openJoin(t, ben, group)
    const before = await readAll(t)
    await ben.as.mutation(api.invites.decline, { groupId: group.groupId })
    await finishJobs(t)

    expect(await ben.as.query(api.invites.listMine)).toEqual([])
    const after = await readAll(t)
    expect([after.history, after.entries, after.memberships]).toEqual([before.history, before.entries, before.memberships])
    expect(stripeState.payments.get(paymentIntentId)!.status).toBe('canceled')
    expect(await ava.as.query(api.notifications.list)).toMatchObject({
      unread: 1,
      items: [{ kind: 'inviteDeclined', params: { name: 'Ben', group: 'Demo Group' }, read: false }],
    })
  })

  test('the code can be entered again afterwards', async () => {
    const { ben, group } = await setup()
    await enterCode(ben, group.code)
    await ben.as.mutation(api.invites.decline, { groupId: group.groupId })
    await expect(ben.as.mutation(api.invites.decline, { groupId: group.groupId })).rejects.toThrow('INVITE_GONE')
    await joinByWallet(ben, group)
  })
})

describe('notifications', () => {
  test('only the organizer is told of a join, and reading clears the count', async () => {
    const { ava, ben, group } = await setup()
    await joinByWallet(ben, group)
    expect(await ava.as.query(api.notifications.list)).toMatchObject({
      unread: 1,
      items: [{ kind: 'memberJoined', params: { name: 'Ben', group: 'Demo Group', groupId: group.groupId } }],
    })
    expect(await ben.as.query(api.notifications.list)).toEqual({ unread: 0, items: [] })
    await ben.as.mutation(api.notifications.markAllRead)
    expect((await ava.as.query(api.notifications.list)).unread).toBe(1)
    await ava.as.mutation(api.notifications.markAllRead)
    expect(await ava.as.query(api.notifications.list)).toMatchObject({ unread: 0, items: [{ read: true }] })
  })
})

describe('build checks 6 and 7: the 5-group limit', () => {
  test("5 pending invites don't count, so Ben can still create and join", async () => {
    const t = newTest()
    const ben = await addUser(t, 'Ben', 50_000)
    const groups: Awaited<ReturnType<typeof createByWallet>>[] = []
    for (const name of ['Ava', 'Casey']) {
      const organizer = await addUser(t, name, 50_000)
      for (let i = 1; i <= 3; i++) groups.push(await createByWallet(organizer, { name: `${name} ${i}` }))
    }
    for (const group of groups) await enterCode(ben, group.code)
    expect(await ben.as.query(api.invites.listMine)).toHaveLength(6)
    expect((await ben.as.query(api.groups.listMine)).openCount).toBe(0)

    await createByWallet(ben)
    for (const group of groups.slice(0, 4)) {
      await ben.as.mutation(api.invites.acceptWithWallet, { groupId: group.groupId })
    }
    expect((await ben.as.query(api.groups.listMine)).openCount).toBe(5)

    // Check 7: joining is refused at 5, by wallet and by card, with no charge.
    const { groupId } = groups[4]
    const wallet = await walletOf(t, ben)
    await expect(ben.as.mutation(api.invites.acceptWithWallet, { groupId })).rejects.toThrow('GROUP_LIMIT')
    await expect(ben.as.action(api.paymentsActions.openJoin, { groupId })).rejects.toThrow('GROUP_LIMIT')
    expect(await walletOf(t, ben)).toBe(wallet)
    expect(stripeState.payments.size).toBe(0)
    expect((await ben.as.query(api.invites.review, { groupId }))!.atGroupLimit).toBe(true)

    // A Completed group frees a place.
    await t.run(async (ctx) => ctx.db.patch('groups', groups[0].groupId, { status: 'completed' }))
    await ben.as.mutation(api.invites.acceptWithWallet, { groupId })
  })
})

