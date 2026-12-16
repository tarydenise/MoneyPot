// SR2 (Payout Requests): the Testing criteria in SRS Section 4, and the rules
// in build spec section 3. The seeded request is tested in seed.test.ts.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { resetStripe } from './fakeStripe.setup'
import { DAY_MS, requestCutoffAt } from './lib/time'
import {
  addUser,
  createByWallet,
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

// As in payout.test.ts: a weekly group started Wed Dec 16, 3:00 PM MST.
// Round 1 is due Wed Dec 23, 11:45 AM MST, so new requests close Tue Dec 22, 11:45 AM.
const START = Date.parse('2026-12-16T22:00:00Z')
const DUE = Date.parse('2026-12-23T18:45:00Z')
const CUTOFF = Date.parse('2026-12-22T18:45:00Z')
const WEEK = 7 * DAY_MS
const REASON = 'Rent is due on the 5th'

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// Ava (organizer), Ben, Casey and Dana in a $50 weekly group, each with $150
// before the security deposit. Members are in that order for the draw.
async function fourMembers() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 15_000)
  const ben = await addUser(t, 'Ben', 15_000)
  const casey = await addUser(t, 'Casey', 15_000)
  const dana = await addUser(t, 'Dana', 15_000)
  const groupId = await startGroupOf(ava, [ben, casey, dana])
  return { t, ava, ben, casey, dana, all: [ava, ben, casey, dana], groupId }
}

const request = (user: TestUser, groupId: Id<'groups'>, reason = REASON) =>
  user.as.mutation(api.payoutRequests.create, { groupId, reason })

const vote = (user: TestUser, requestId: Id<'payoutRequests'>, choice: 'yes' | 'no') =>
  user.as.mutation(api.payoutRequests.vote, { requestId, vote: choice })

const refused = (code: string) => expect.objectContaining({ data: { code } })

async function round(t: T, number: number) {
  return (await readAll(t)).rounds.find((r) => r.number === number)!
}

async function requestsOf(t: T) {
  return await t.run(async (ctx) => ({
    requests: await ctx.db.query('payoutRequests').collect(),
    votes: await ctx.db.query('votes').collect(),
  }))
}

describe('approved when "yes" votes outnumber or tie "no" votes', () => {
  // [yes voters, no voters]. Ben requests; Ava, Casey and Dana can vote.
  test.each([
    ['1–0', ['ava'], []],
    ['1–1', ['ava'], ['casey']],
    ['2–1', ['ava', 'casey'], ['dana']],
    ['0–0', [], []],
  ] as const)('%s: the requester receives the pot, not the draw', async (_, yes, no) => {
    const users = await fourMembers()
    const { t, ben, all, groupId } = users
    for (const user of all) await payFromWallet(user, groupId)
    const requestId = await request(ben, groupId)
    for (const name of yes) await vote(users[name], requestId, 'yes')
    for (const name of no) await vote(users[name], requestId, 'no')

    rigDraws([0, 4]) // The draw would pick Ava.
    await runDue(t, DUE)

    expect(await round(t, 1)).toMatchObject({ recipientId: ben.userId, chosenBy: 'request', potCents: 20_000 })
    const { requests } = await requestsOf(t)
    expect(requests[0]).toMatchObject({ state: 'approved', closedAt: DUE })
    // $150 − $50 security deposit − $50 contribution + $200 pot.
    expect(await walletOf(t, ben)).toBe(25_000)
    expect((await pageOf(ben, groupId)).payoutRequest).toMatchObject({
      state: 'approved',
      yes: yes.length,
      no: no.length,
    })
  })
})

describe('not approved when "no" votes outnumber "yes" votes', () => {
  test.each([
    ['0–1', [], ['ava']],
    ['1–2', ['ava'], ['casey', 'dana']],
  ] as const)('%s: the random draw picks the recipient', async (_, yes, no) => {
    const users = await fourMembers()
    const { t, ben, casey, all, groupId } = users
    for (const user of all) await payFromWallet(user, groupId)
    const requestId = await request(ben, groupId)
    for (const name of yes) await vote(users[name], requestId, 'yes')
    for (const name of no) await vote(users[name], requestId, 'no')

    rigDraws([2, 4]) // The draw picks Casey.
    await runDue(t, DUE)

    expect(await round(t, 1)).toMatchObject({ recipientId: casey.userId, chosenBy: 'draw' })
    const { requests } = await requestsOf(t)
    expect(requests[0]).toMatchObject({ state: 'notApproved', closedAt: DUE })
    expect(await walletOf(t, casey)).toBe(25_000)
    expect(await walletOf(t, ben)).toBe(5_000)
  })

  test('the draw can still pick the requester', async () => {
    const { t, ava, ben, groupId } = await fourMembers()
    const requestId = await request(ben, groupId)
    await vote(ava, requestId, 'no')
    rigDraws([1, 4])
    await runDue(t, DUE)
    expect(await round(t, 1)).toMatchObject({ recipientId: ben.userId, chosenBy: 'draw' })
    expect((await requestsOf(t)).requests[0].state).toBe('notApproved')
  })
})

describe('one open request per round', () => {
  test('a second request in the same round is refused', async () => {
    const { t, ben, casey, groupId } = await fourMembers()
    await request(ben, groupId)
    await expect(request(casey, groupId)).rejects.toEqual(refused('REQUEST_OPEN'))
    await expect(request(ben, groupId)).rejects.toEqual(refused('REQUEST_OPEN'))
    expect((await requestsOf(t)).requests).toHaveLength(1)
  })
})

describe('voting', () => {
  test('the requester cannot vote', async () => {
    const { t, ben, groupId } = await fourMembers()
    const requestId = await request(ben, groupId)
    await expect(vote(ben, requestId, 'yes')).rejects.toEqual(refused('REQUESTER_CANNOT_VOTE'))
    expect((await requestsOf(t)).votes).toEqual([])
  })

  test('a member can change their vote until the payout deadline; it stays one vote', async () => {
    const { t, ava, ben, casey, groupId } = await fourMembers()
    const requestId = await request(ben, groupId)
    await vote(ava, requestId, 'yes')
    expect((await pageOf(casey, groupId)).payoutRequest).toMatchObject({ yes: 1, no: 0 })
    await vote(ava, requestId, 'no')
    expect((await pageOf(casey, groupId)).payoutRequest).toMatchObject({ yes: 0, no: 1 })
    expect((await pageOf(ava, groupId)).payoutRequest!.myVote).toBe('no')
    expect((await requestsOf(t)).votes).toHaveLength(1)

    // Changed back to yes just before the deadline, so it's approved at 1–0.
    vi.setSystemTime(DUE - 1)
    await vote(ava, requestId, 'yes')
    rigDraws([0, 4])
    await runDue(t, DUE)
    expect(await round(t, 1)).toMatchObject({ recipientId: ben.userId, chosenBy: 'request' })
  })

  test('voting closes at the payout deadline', async () => {
    const { ava, ben, groupId } = await fourMembers()
    const requestId = await request(ben, groupId)
    vi.setSystemTime(DUE)
    await expect(vote(ava, requestId, 'yes')).rejects.toEqual(refused('VOTING_CLOSED'))
    await expect(ben.as.mutation(api.payoutRequests.cancel, { requestId })).rejects.toEqual(refused('VOTING_CLOSED'))
  })

  test('a member who already received the pot can still vote, and the vote counts', async () => {
    const { t, ava, ben, casey, groupId } = await fourMembers()
    rigDraws([0, 4]) // Ava receives round 1.
    await runDue(t, DUE)

    const requestId = await request(ben, groupId)
    await vote(ava, requestId, 'yes')
    await vote(casey, requestId, 'no')
    // 1–1 with Ava's vote. Without it, 0–1 would not be approved.
    rigDraws([1, 3]) // The draw would pick Casey.
    await runDue(t, DUE + WEEK)
    expect(await round(t, 2)).toMatchObject({ recipientId: ben.userId, chosenBy: 'request' })
  })

  test('a non-member cannot vote', async () => {
    const { t, ben, groupId } = await fourMembers()
    const stranger = await addUser(t, 'Eli')
    const requestId = await request(ben, groupId)
    await expect(vote(stranger, requestId, 'yes')).rejects.toEqual(refused('NOT_MEMBER'))
  })
})

describe('screens show vote totals only, never who voted', () => {
  test("every member's page has the totals and only their own vote", async () => {
    const { ava, ben, casey, dana, groupId } = await fourMembers()
    const requestId = await request(ben, groupId)
    await vote(ava, requestId, 'yes')
    await vote(casey, requestId, 'no')

    const shown = (myVote: 'yes' | 'no' | null, isMine = false) => ({
      id: requestId,
      requesterName: 'Ben',
      reason: REASON,
      state: 'open',
      yes: 1,
      no: 1,
      myVote,
      isMine,
      closesAt: DUE,
    })
    // toEqual: exactly these fields, so no voter list or name.
    expect((await pageOf(dana, groupId)).payoutRequest).toEqual(shown(null))
    expect((await pageOf(ava, groupId)).payoutRequest).toEqual(shown('yes'))
    expect((await pageOf(casey, groupId)).payoutRequest).toEqual(shown('no'))
    expect((await pageOf(ben, groupId)).payoutRequest).toEqual(shown(null, true))
  })
})

describe('new requests close one day before the payout day, at the payout deadline clock time', () => {
  test('Dec 23, 11:45 AM MST → Dec 22, 11:45 AM MST', () => {
    expect(requestCutoffAt(DUE)).toBe(CUTOFF)
  })

  test('across daylight saving: the same Mountain Time clock time, 23 hours earlier', () => {
    // Due Sun Mar 14, 2027, 11:45 AM MDT; DST began at 2 AM that day.
    const due = Date.parse('2027-03-14T17:45:00Z')
    expect(requestCutoffAt(due)).toBe(Date.parse('2027-03-13T18:45:00Z')) // 11:45 AM MST
  })

  test('just before the cutoff: allowed; at the cutoff: refused', async () => {
    const { t, ben, casey, groupId } = await fourMembers()
    expect((await pageOf(ben, groupId)).canRequest).toEqual({ cutoffAt: CUTOFF, blocked: null })

    vi.setSystemTime(CUTOFF - 1)
    const requestId = await request(ben, groupId)
    await ben.as.mutation(api.payoutRequests.cancel, { requestId })

    vi.setSystemTime(CUTOFF)
    await expect(request(casey, groupId)).rejects.toEqual(refused('REQUESTS_CLOSED'))
    expect((await pageOf(casey, groupId)).canRequest).toEqual({ cutoffAt: CUTOFF, blocked: 'closed' })
    expect((await requestsOf(t)).requests.map((r) => r.state)).toEqual(['cancelled'])
  })
})

describe('cancel', () => {
  test('only the requester, while Open; a cancelled request never counts', async () => {
    const { t, ava, ben, casey, groupId } = await fourMembers()
    const requestId = await request(ben, groupId)
    await vote(ava, requestId, 'yes')
    await expect(casey.as.mutation(api.payoutRequests.cancel, { requestId })).rejects.toEqual(
      refused('NOT_REQUESTER'),
    )

    const cancelAt = START + DAY_MS
    vi.setSystemTime(cancelAt)
    await ben.as.mutation(api.payoutRequests.cancel, { requestId })
    expect((await requestsOf(t)).requests[0]).toMatchObject({ state: 'cancelled', closedAt: cancelAt })
    await expect(vote(casey, requestId, 'yes')).rejects.toEqual(refused('VOTING_CLOSED'))
    await expect(ben.as.mutation(api.payoutRequests.cancel, { requestId })).rejects.toEqual(refused('VOTING_CLOSED'))
    expect((await pageOf(ava, groupId)).payoutRequest).toBeNull()

    rigDraws([2, 4]) // Casey.
    await runDue(t, DUE)
    expect(await round(t, 1)).toMatchObject({ recipientId: casey.userId, chosenBy: 'draw' })
    expect((await requestsOf(t)).requests[0].state).toBe('cancelled')
  })

  test('after a cancel, a new request can be made in the same round; old votes do not carry over', async () => {
    const { t, ava, ben, casey, groupId } = await fourMembers()
    const first = await request(ben, groupId)
    await vote(ava, first, 'no')
    await ben.as.mutation(api.payoutRequests.cancel, { requestId: first })

    const second = await request(casey, groupId, 'School fees')
    expect((await pageOf(ava, groupId)).payoutRequest).toMatchObject({
      id: second,
      requesterName: 'Casey',
      yes: 0,
      no: 0,
      myVote: null,
    })
    rigDraws([0, 4])
    await runDue(t, DUE)
    // 0–0 is approved.
    expect(await round(t, 1)).toMatchObject({ recipientId: casey.userId, chosenBy: 'request' })
  })
})

describe('who can request', () => {
  test('a member who received the pot is refused', async () => {
    const { t, ava, groupId } = await fourMembers()
    rigDraws([0, 4])
    await runDue(t, DUE)
    await expect(request(ava, groupId)).rejects.toEqual(refused('ALREADY_RECEIVED'))
    expect((await pageOf(ava, groupId)).canRequest!.blocked).toBe('received')
  })

  test('unavailable when only one member has not received the pot', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 15_000)
    const ben = await addUser(t, 'Ben', 15_000)
    const groupId = await startGroupOf(ava, [ben])
    rigDraws([0, 2])
    await runDue(t, DUE)
    await expect(request(ben, groupId)).rejects.toEqual(refused('REQUESTS_UNAVAILABLE'))
    expect((await pageOf(ben, groupId)).canRequest!.blocked).toBe('oneLeft')
  })

  test('a Frozen member can request', async () => {
    const { t, ava, ben, groupId } = await fourMembers()
    // An Owed debt from Ben to Ava, as if from another group's round.
    await t.run(async (ctx) => {
      const { _id: roundId } = (await ctx.db.query('rounds').first())!
      const contribution = (await ctx.db.query('contributions').first())!
      await ctx.db.insert('debts', {
        debtorId: ben.userId,
        creditorId: ava.userId,
        groupId,
        roundId,
        contributionId: contribution._id,
        amountCents: 5_000,
        recordedAt: START,
      })
    })
    expect((await ben.as.query(api.users.me))!.isFrozen).toBe(true)
    await request(ben, groupId)
    expect((await pageOf(ava, groupId)).payoutRequest).toMatchObject({ requesterName: 'Ben', state: 'open' })
  })

  test('refused: a non-member, a group that is not Active, and a blank or too-long reason', async () => {
    const { t, ben, groupId } = await fourMembers()
    const stranger = await addUser(t, 'Eli', 15_000)
    await expect(request(stranger, groupId)).rejects.toEqual(refused('NOT_MEMBER'))

    const joining = await createByWallet(stranger)
    await expect(request(stranger, joining.groupId)).rejects.toEqual(refused('REQUEST_GROUP_NOT_ACTIVE'))
    expect((await pageOf(stranger, joining.groupId)).canRequest).toBeNull()

    await expect(request(ben, groupId, '   ')).rejects.toEqual(refused('REASON_INVALID'))
    await expect(request(ben, groupId, 'x'.repeat(201))).rejects.toEqual(refused('REASON_INVALID'))
    await request(ben, groupId, `  ${'x'.repeat(200)}  `)
    expect((await requestsOf(t)).requests[0].reason).toBe('x'.repeat(200))
  })
})
