// MH3 (Group Start): the Testing criteria in SRS Section 4.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import { resetStripe } from './fakeStripe.setup'
import { addUser, createByWallet, expectWalletsAddUp, joinByWallet, newTest, readAll } from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

// Wednesday Dec 16, 2026, 3:00 PM Mountain. The payout deadline is 11:45 AM.
const START = Date.parse('2026-12-16T22:00:00Z')

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('starting at the member count', () => {
  test('the last member to join sets the group to Active, with every round and round 1 Unpaid', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    const casey = await addUser(t, 'Casey', 50_000)
    const group = await createByWallet(ava)
    await joinByWallet(ben, group)
    expect((await ava.as.query(api.groups.page, { groupId: group.groupId }))!.status).toBe('joining')
    await joinByWallet(casey, group)

    const page = (await casey.as.query(api.groups.page, { groupId: group.groupId }))!
    expect(page).toMatchObject({ status: 'active', memberCount: 3, fullPotCents: 15_000, inviteCode: null })
    expect(page.nextPayout).toEqual({ round: 1, dueAt: Date.parse('2026-12-23T18:45:00Z') })
    expect(page.history.map((e) => e.kind)).toEqual(['start', 'join', 'join', 'join'])

    const { rounds, contributions, groups } = await readAll(t)
    expect(rounds.map((r) => [r.number, new Date(r.dueAt).toISOString()])).toEqual([
      [1, '2026-12-23T18:45:00.000Z'],
      [2, '2026-12-30T18:45:00.000Z'],
      [3, '2027-01-06T18:45:00.000Z'],
    ])
    expect(contributions).toHaveLength(3)
    expect(contributions.every((c) => c.roundId === rounds[0]._id && c.status === 'unpaid')).toBe(true)
    // Security deposits are held apart from the group balance.
    expect(groups[0].balanceCents).toBe(0)
    await expectWalletsAddUp(t)
  })
})

describe('first payout day: one frequency interval after the start', () => {
  test.each([
    ['weekly', '2026-12-23T18:45:00.000Z'],
    ['biweekly', '2026-12-30T18:45:00.000Z'],
    ['monthly', '2027-01-16T18:45:00.000Z'],
  ] as const)('%s', async (frequency, expected) => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    const group = await createByWallet(ava, { frequency, memberCount: 2 })
    await joinByWallet(ben, group)
    const page = (await ava.as.query(api.groups.page, { groupId: group.groupId }))!
    expect(new Date(page.nextPayout!.dueAt).toISOString()).toBe(expected)
  })
})

describe('Close joining', () => {
  // The SRS Demo: 2 of 3 members.
  async function twoOfThree() {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    const group = await createByWallet(ava)
    return { t, ava, ben, group, groupId: group.groupId }
  }

  test('with 2 of 3 members: Active, full pot $150 → $100, 2 rounds, first payout day 7 days later', async () => {
    const { t, ava, ben, group, groupId } = await twoOfThree()
    await joinByWallet(ben, group)
    expect((await ava.as.query(api.groups.page, { groupId }))!.fullPotCents).toBe(15_000)

    await ava.as.mutation(api.groups.closeJoining, { groupId })

    const page = (await ben.as.query(api.groups.page, { groupId }))!
    expect(page).toMatchObject({ status: 'active', memberCount: 2, fullPotCents: 10_000, inviteCode: null })
    expect(page.nextPayout).toEqual({ round: 1, dueAt: Date.parse('2026-12-23T18:45:00Z') })
    expect(page.history.map((e) => e.kind)).toEqual(['start', 'join', 'join'])
    const { rounds, contributions } = await readAll(t)
    expect(rounds.map((r) => r.number)).toEqual([1, 2])
    expect(contributions.map((c) => c.status)).toEqual(['unpaid', 'unpaid'])
  })

  test('refused with 1 member, and the group stays Joining', async () => {
    const { ava, groupId } = await twoOfThree()
    await expect(ava.as.mutation(api.groups.closeJoining, { groupId })).rejects.toThrow('NOT_ENOUGH_MEMBERS')
    expect((await ava.as.query(api.groups.page, { groupId }))!.status).toBe('joining')
  })

  test('refused for a member who is not the organizer, a non-member and a logged-out caller', async () => {
    const { t, ava, ben, group, groupId } = await twoOfThree()
    await joinByWallet(ben, group)
    const casey = await addUser(t, 'Casey')
    for (const user of [ben, casey]) {
      await expect(user.as.mutation(api.groups.closeJoining, { groupId })).rejects.toThrow('NOT_ORGANIZER')
    }
    await expect(t.mutation(api.groups.closeJoining, { groupId })).rejects.toThrow('NOT_SIGNED_IN')
    expect((await ava.as.query(api.groups.page, { groupId }))!.status).toBe('joining')
  })

  test('refused once the group has started, so it starts only once', async () => {
    const { t, ava, ben, group, groupId } = await twoOfThree()
    await joinByWallet(ben, group)
    await ava.as.mutation(api.groups.closeJoining, { groupId })
    await expect(ava.as.mutation(api.groups.closeJoining, { groupId })).rejects.toThrow('GROUP_NOT_JOINING')
    expect((await readAll(t)).rounds).toHaveLength(2)
  })
})
