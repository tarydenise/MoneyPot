// SR5 (Member Goals and Goal Card): the Testing criteria in SRS Section 4 that
// the server decides, and the goal rules in the README change log. The image
// itself is built in the browser and checked by hand.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { deliver, payByCard, resetStripe } from './fakeStripe.setup'
import type { Goal } from './lib/goalRules'
import { DAY_MS } from './lib/time'
import {
  addUser,
  createByWallet,
  enterCode,
  newTest,
  openJoin,
  pageOf,
  payFromWallet,
  readAll,
  rigDraws,
  runDue,
  startGroupOf,
  type TestUser,
} from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

// As in payout.test.ts: round 1 of a weekly group is due Dec 23, 11:45 AM.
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

const CAR: Goal = { title: 'Car fund', icon: 'car' }
const TONGA: Goal = { title: 'Trip home to Tonga', icon: 'plane' }

const setGoal = (user: TestUser, groupId: Id<'groups'>, goal: Goal | null) =>
  user.as.mutation(api.goals.set, { groupId, goal })
const cardOf = (user: TestUser, groupId: Id<'groups'>) => user.as.query(api.goals.card, { groupId })
const goalsOf = async (user: TestUser, groupId: Id<'groups'>) =>
  (await pageOf(user, groupId)).members.map((m) => [m.name, m.goal])

/** Enters the code, sets the goal on the invite page, and pays from the wallet. */
async function joinWithGoal(user: TestUser, group: { groupId: Id<'groups'>; code: string }, goal: Goal | null) {
  await enterCode(user, group.code)
  await user.as.mutation(api.goals.setOnInvite, { groupId: group.groupId, goal })
  await user.as.mutation(api.invites.acceptWithWallet, { groupId: group.groupId })
}

async function threeMembers() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 50_000)
  const ben = await addUser(t, 'Ben', 50_000)
  const casey = await addUser(t, 'Casey', 50_000)
  return { t, ava, ben, casey, all: [ava, ben, casey] }
}

describe('goals: seen only by members of the group', () => {
  test("members see every member's goal; an invite holder, a non-member and a logged-out caller don't", async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const sela = await addUser(t, 'Sela')
    const group = await createByWallet(ava)
    await setGoal(ava, group.groupId, CAR)
    await joinWithGoal(ben, group, TONGA)
    await enterCode(casey, group.code)

    for (const member of [ava, ben]) {
      expect(await goalsOf(member, group.groupId)).toEqual([
        ['Ava', CAR],
        ['Ben', TONGA],
      ])
    }
    // Casey is reviewing the group before joining: no members list, no goals.
    const review = await casey.as.query(api.invites.review, { groupId: group.groupId })
    expect(Object.keys(review!).sort()).toEqual(
      ['atGroupLimit', 'contributionCents', 'frequency', 'fullPotCents', 'groupId', 'joinedCount', 'memberCount', 'name', 'organizerName'].sort(),
    )
    expect(JSON.stringify(review)).not.toMatch(/Car fund|Tonga/)
    for (const outsider of [casey, sela]) {
      expect(await outsider.as.query(api.groups.page, { groupId: group.groupId })).toBeNull()
      expect(await cardOf(outsider, group.groupId)).toBeNull()
    }
    expect(await t.query(api.groups.page, { groupId: group.groupId })).toBeNull()
    expect(await t.query(api.goals.card, { groupId: group.groupId })).toBeNull()
  })

  test('only a member can set a goal, and only on their own invite or membership', async () => {
    const { t, ava, ben } = await threeMembers()
    const sela = await addUser(t, 'Sela')
    const group = await createByWallet(ava)
    await expect(setGoal(sela, group.groupId, CAR)).rejects.toThrow('NOT_MEMBER')
    await expect(sela.as.mutation(api.goals.setOnInvite, { groupId: group.groupId, goal: CAR })).rejects.toThrow(
      'INVITE_GONE',
    )
    await expect(t.mutation(api.goals.set, { groupId: group.groupId, goal: CAR })).rejects.toThrow('NOT_SIGNED_IN')
    // Ben's goal on his own invite doesn't touch Ava's.
    await enterCode(ben, group.code)
    await ben.as.mutation(api.goals.setOnInvite, { groupId: group.groupId, goal: TONGA })
    expect(await goalsOf(ava, group.groupId)).toEqual([['Ava', null]])
  })
})

describe('goal card: not offered before the member receives the pot; offered after a smaller pot too', () => {
  test('not before the pot; after it, only to the recipient', async () => {
    const { t, ava, ben, casey, all } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben, casey])
    await setGoal(ben, groupId, TONGA)
    for (const user of all) await payFromWallet(user, groupId)
    for (const user of all) {
      expect(await cardOf(user, groupId)).toBeNull()
      expect((await pageOf(user, groupId)).goalCardOffered).toBe(false)
    }

    rigDraws([1, 3])
    await runDue(t, DUE)
    expect(await cardOf(ben, groupId)).toEqual({ groupId, groupName: 'Demo Group', goal: TONGA, canEdit: true })
    expect((await pageOf(ben, groupId)).goalCardOffered).toBe(true)
    for (const user of [ava, casey]) {
      expect(await cardOf(user, groupId)).toBeNull()
      expect((await pageOf(user, groupId)).goalCardOffered).toBe(false)
    }
  })

  test("a smaller pot: the recipient missed their own contribution", async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben, casey])
    await setGoal(ava, groupId, CAR)
    for (const user of [ben, casey]) await payFromWallet(user, groupId)
    rigDraws([0, 3])
    await runDue(t, DUE)
    expect((await readAll(t)).rounds[0].potCents).toBe(10_000)
    expect(await cardOf(ava, groupId)).toMatchObject({ goal: CAR })
  })

  test('a pot that repaid debts', async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben, casey])
    await setGoal(ava, groupId, CAR)
    // Ava misses rounds 1 and 2: her security deposit covers round 1, and round 2 is a debt to Ben.
    rigDraws([2, 3], [1, 2])
    for (const at of [DUE, DUE + WEEK]) {
      for (const user of [ben, casey]) await payFromWallet(user, groupId)
      await runDue(t, at)
    }
    expect(await cardOf(ava, groupId)).toBeNull()
    for (const user of [ava, ben, casey]) await payFromWallet(user, groupId)
    await runDue(t, DUE + 2 * WEEK)
    expect((await pageOf(ava, groupId)).myPot).toEqual({ potCents: 15_000, debtsRepaidCents: 5_000 })
    expect(await cardOf(ava, groupId)).toMatchObject({ goal: CAR })
  })

  test('a $0 pot: every contribution Missed', async () => {
    const { t, ava, ben, casey } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben, casey])
    await setGoal(casey, groupId, CAR)
    rigDraws([0, 3], [0, 2])
    await runDue(t, DUE + 2 * WEEK)
    expect((await readAll(t)).rounds[2]).toMatchObject({ recipientId: casey.userId, potCents: 0 })
    expect(await cardOf(casey, groupId)).toMatchObject({ goal: CAR })
  })

  test('a recipient with no goal is offered the card with no goal', async () => {
    const { t, ava, ben } = await threeMembers()
    const groupId = await startGroupOf(ava, [ben])
    rigDraws([0, 2])
    await runDue(t, DUE)
    expect(await cardOf(ava, groupId)).toEqual({ groupId, groupName: 'Demo Group', goal: null, canEdit: true })
  })
})

describe('goal rules', () => {
  test('the goal set on the invite page joins with the member, by wallet', async () => {
    const { ava, ben, casey } = await threeMembers()
    const group = await createByWallet(ava)
    await joinWithGoal(ben, group, TONGA)
    await joinWithGoal(casey, group, null)
    expect(await goalsOf(ava, group.groupId)).toEqual([
      ['Ava', null],
      ['Ben', TONGA],
      ['Casey', null],
    ])
  })

  test('the goal set on the invite page joins with the member, by card', async () => {
    const { t, ava, ben } = await threeMembers()
    const group = await createByWallet(ava)
    await enterCode(ben, group.code)
    await ben.as.mutation(api.goals.setOnInvite, { groupId: group.groupId, goal: TONGA })
    const { paymentIntentId } = await openJoin(t, ben, group)
    payByCard(paymentIntentId)
    expect(await deliver(t, paymentIntentId)).toBe(200)
    expect(await goalsOf(ava, group.groupId)).toEqual([
      ['Ava', null],
      ['Ben', TONGA],
    ])
    expect((await readAll(t)).invites).toEqual([])
  })

  test('the organizer has no goal after creating, and sets theirs on the group page', async () => {
    const { ava } = await threeMembers()
    const group = await createByWallet(ava)
    expect(await goalsOf(ava, group.groupId)).toEqual([['Ava', null]])
    expect((await pageOf(ava, group.groupId)).canEditGoal).toBe(true)
    await setGoal(ava, group.groupId, CAR)
    expect(await goalsOf(ava, group.groupId)).toEqual([['Ava', CAR]])
  })

  test('title: trimmed, 1–40 characters; blank or spaces-only means no goal', async () => {
    const { ava, ben } = await threeMembers()
    const group = await createByWallet(ava)
    const own = async () => (await goalsOf(ava, group.groupId))[0][1]

    await setGoal(ava, group.groupId, { title: '  Car fund  ', icon: 'car' })
    expect(await own()).toEqual(CAR)
    await setGoal(ava, group.groupId, { title: 'a'.repeat(40), icon: 'house' })
    expect(await own()).toEqual({ title: 'a'.repeat(40), icon: 'house' })
    // Counted in characters, so Tongan letters count once each.
    await setGoal(ava, group.groupId, { title: 'ʻ'.repeat(40), icon: 'house' })
    expect(await own()).toEqual({ title: 'ʻ'.repeat(40), icon: 'house' })
    await expect(setGoal(ava, group.groupId, { title: 'a'.repeat(41), icon: 'house' })).rejects.toThrow(
      'GOAL_TITLE_TOO_LONG',
    )
    expect(await own()).toEqual({ title: 'ʻ'.repeat(40), icon: 'house' })
    for (const title of ['', '   ']) {
      await setGoal(ava, group.groupId, CAR)
      await setGoal(ava, group.groupId, { title, icon: 'car' })
      expect(await own()).toBeNull()
    }
    await setGoal(ava, group.groupId, CAR)
    await setGoal(ava, group.groupId, null)
    expect(await own()).toBeNull()

    // The same rules on the invite page.
    await enterCode(ben, group.code)
    await expect(
      ben.as.mutation(api.goals.setOnInvite, { groupId: group.groupId, goal: { title: 'a'.repeat(41), icon: 'car' } }),
    ).rejects.toThrow('GOAL_TITLE_TOO_LONG')
    await joinWithGoal(ben, group, { title: '  Trip home to Tonga ', icon: 'plane' })
    expect((await goalsOf(ava, group.groupId))[1][1]).toEqual(TONGA)
  })

  test('changes while Joining and Active; locked once Completed, when the card still downloads', async () => {
    const { t, ava, ben } = await threeMembers()
    const group = await createByWallet(ava, { memberCount: 2 })
    await setGoal(ava, group.groupId, CAR)
    await joinWithGoal(ben, group, TONGA)
    // Ben filled the group, so it's Active.
    expect((await pageOf(ava, group.groupId)).status).toBe('active')
    await setGoal(ava, group.groupId, { title: 'New car', icon: 'car' })
    await setGoal(ben, group.groupId, null)

    rigDraws([0, 2])
    for (const at of [DUE, DUE + WEEK]) {
      for (const user of [ava, ben]) await payFromWallet(user, group.groupId)
      await runDue(t, at)
    }
    const page = await pageOf(ava, group.groupId)
    expect(page).toMatchObject({ status: 'completed', canEditGoal: false, goalCardOffered: true })
    expect(await cardOf(ava, group.groupId)).toEqual({
      groupId: group.groupId,
      groupName: 'Demo Group',
      goal: { title: 'New car', icon: 'car' },
      canEdit: false,
    })
    // Ben received the pot with no goal, and can't add one now.
    expect(await cardOf(ben, group.groupId)).toMatchObject({ goal: null, canEdit: false })
    for (const user of [ava, ben]) {
      await expect(setGoal(user, group.groupId, CAR)).rejects.toThrow('GOAL_LOCKED')
    }
    expect(await goalsOf(ava, group.groupId)).toEqual([
      ['Ava', { title: 'New car', icon: 'car' }],
      ['Ben', null],
    ])
  })

  test('locked once Cancelled', async () => {
    const { ava } = await threeMembers()
    const group = await createByWallet(ava)
    await ava.as.mutation(api.groups.cancel, { groupId: group.groupId })
    expect((await pageOf(ava, group.groupId)).canEditGoal).toBe(false)
    await expect(setGoal(ava, group.groupId, CAR)).rejects.toThrow('GOAL_LOCKED')
  })
})
