// SR6 (Announcement Room): the server's side of the SRS Testing criteria.
// Opens 10 minutes before the payout deadline, not earlier; closes 10 minutes
// after, deleting chat and bursts; group members only; the countdown's
// deadline; and Advance Time opening and closing rooms in date order.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { resetStripe } from './fakeStripe.setup'
import { presence } from './lib/rooms'
import { DAY_MS, ROOM_MS } from './lib/time'
import { addUser, drain, newTest, pageOf, readAll, runDue, startGroupOf, type T, type TestUser } from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

const START = Date.parse('2026-12-16T22:00:00Z')
// Round 1 of a weekly group started at START: 11:45 AM Mountain, a week later.
const DUE = Date.parse('2026-12-23T18:45:00Z')
const OPENS = DUE - ROOM_MS
const CLOSES = DUE + ROOM_MS
const WEEK = 7 * DAY_MS

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function demoGroup() {
  const t = newTest()
  const ava = await addUser(t, 'Ava', 50_000)
  const ben = await addUser(t, 'Ben', 50_000)
  const carol = await addUser(t, 'Carol', 50_000)
  const groupId = await startGroupOf(ava, [ben])
  return { t, ava, ben, carol, groupId }
}

const roomOf = (user: TestUser, groupId: Id<'groups'>) => user.as.query(api.rooms.room, { groupId })
const messagesOf = (user: TestUser, groupId: Id<'groups'>) => user.as.query(api.rooms.messages, { groupId })
const joinedOf = (user: TestUser, groupId: Id<'groups'>) => user.as.query(api.rooms.joined, { groupId })
const join = (user: TestUser, groupId: Id<'groups'>, sessionId = 'tab') =>
  user.as.mutation(api.rooms.heartbeat, { groupId, sessionId, interval: 10_000 })
const send = (user: TestUser, groupId: Id<'groups'>, text: string) => user.as.mutation(api.rooms.send, { groupId, text })
const burst = (user: TestUser, groupId: Id<'groups'>, emoji: string) => user.as.mutation(api.rooms.burst, { groupId, emoji })

async function roomOpenedFor(t: T, user: TestUser) {
  const { notifications } = await readAll(t)
  return notifications.filter((n) => n.userId === user.userId && n.kind === 'roomOpened').map((n) => ({ at: n.at, params: n.params }))
}

const roundOne = async (t: T, groupId: Id<'groups'>) =>
  (await readAll(t)).rounds.find((r) => r.groupId === groupId && r.number === 1)!

describe('opening', () => {
  test('the room is set for 10 minutes before the payout deadline to 10 minutes after', async () => {
    const { ava, groupId } = await demoGroup()
    const page = await pageOf(ava, groupId)
    expect(page.nextPayout!.dueAt).toBe(DUE)
    expect(page.room).toEqual({ open: false, opensAt: OPENS, closesAt: CLOSES })
  })

  test('not open 1 second before; open at 10 minutes before, and every member is told', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await runDue(t, OPENS - 1_000)
    expect(await roomOf(ava, groupId)).toBeNull()
    expect((await pageOf(ava, groupId)).room!.open).toBe(false)
    await expect(send(ava, groupId, 'hi')).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
    await expect(join(ava, groupId)).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
    expect(await roomOpenedFor(t, ava)).toEqual([])

    await runDue(t, OPENS)
    expect((await pageOf(ava, groupId)).room).toEqual({ open: true, opensAt: OPENS, closesAt: CLOSES })
    // The countdown runs to the payout deadline.
    expect(await roomOf(ben, groupId)).toEqual({
      roundId: (await roundOne(t, groupId))._id,
      round: 1,
      groupName: 'Demo Group',
      dueAt: DUE,
      closesAt: CLOSES,
      recipient: null,
    })
    for (const user of [ava, ben]) {
      expect(await roomOpenedFor(t, user)).toEqual([{ at: OPENS, params: { group: 'Demo Group', groupId, round: 1 } }])
    }
  })

  test('the safety check opens a room the job missed, recorded at the opening time', async () => {
    const { t, ava, groupId } = await demoGroup()
    vi.setSystemTime(OPENS + 30_000)
    await t.mutation(internal.events.safetyCheck, {})
    expect(await roomOf(ava, groupId)).not.toBeNull()
    expect(await roomOpenedFor(t, ava)).toMatchObject([{ at: OPENS }])
  })
})

describe('in the room', () => {
  async function openRoom() {
    const setup = await demoGroup()
    await runDue(setup.t, OPENS)
    return setup
  }

  test('both members join, see each other in the joined list, chat and send bursts', async () => {
    const { ava, ben, groupId } = await openRoom()
    await join(ava, groupId)
    await join(ben, groupId)
    // A second heartbeat adds no second joined line.
    await join(ava, groupId)
    await send(ava, groupId, '  Who is it gonna be 👀  ')
    await burst(ben, groupId, '🎉')
    for (const user of [ava, ben]) {
      expect((await joinedOf(user, groupId))!.map((p) => p.name).sort()).toEqual(['Ava', 'Ben'])
      expect((await messagesOf(user, groupId))!.map((m) => [m.name, m.kind, m.text])).toEqual([
        ['Ava', 'joined', ''],
        ['Ben', 'joined', ''],
        ['Ava', 'chat', 'Who is it gonna be 👀'],
        ['Ben', 'emoji', '🎉'],
      ])
    }
  })

  test('Leave takes the member off the joined list', async () => {
    const { ava, ben, groupId } = await openRoom()
    const token = await join(ava, groupId)
    await join(ben, groupId)
    await ava.as.mutation(api.rooms.disconnect, { sessionToken: token })
    expect((await joinedOf(ben, groupId))!.map((p) => p.name)).toEqual(['Ben'])
  })

  test('chat: 1 to 200 characters once trimmed', async () => {
    const { ava, groupId } = await openRoom()
    for (const text of ['', '   ', 'x'.repeat(201)]) {
      await expect(send(ava, groupId, text)).rejects.toMatchObject({ data: { code: 'CHAT_INVALID' } })
    }
    await send(ava, groupId, 'x'.repeat(200))
    await send(ava, groupId, ` ${'y'.repeat(200)} `)
    expect((await messagesOf(ava, groupId))!.map((m) => m.text.length)).toEqual([200, 200])
  })

  test('bursts: only the five; tap as fast as you like, and anything over 5 a second is quietly dropped', async () => {
    const { ava, ben, groupId } = await openRoom()
    await expect(burst(ava, groupId, '😀')).rejects.toMatchObject({ data: { code: 'BURST_INVALID' } })
    await expect(burst(ava, groupId, 'hello')).rejects.toMatchObject({ data: { code: 'BURST_INVALID' } })
    const emojiCount = async () => (await messagesOf(ava, groupId))!.filter((m) => m.kind === 'emoji').length

    // Eight taps in the same instant: five land, three are dropped with no error.
    for (const emoji of ['🎉', '👏', '🙌', '💛', '🔥', '🎉', '👏', '🙌']) {
      await expect(burst(ava, groupId, emoji)).resolves.toBeNull()
    }
    expect(await emojiCount()).toBe(5)
    // Another member isn't held up.
    await burst(ben, groupId, '🔥')
    expect(await emojiCount()).toBe(6)
    // Still within the same second: dropped. A second later: they land again.
    vi.setSystemTime(Date.now() + 500)
    await burst(ava, groupId, '💛')
    expect(await emojiCount()).toBe(6)
    vi.setSystemTime(Date.now() + 1_500)
    for (let i = 0; i < 5; i++) await burst(ava, groupId, '🔥')
    expect(await emojiCount()).toBe(11)
  })
})

describe('the reveal and closing', () => {
  test('the recipient shows from the payout deadline until the room closes 10 minutes after; then chat, bursts and the joined list are deleted', async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await runDue(t, OPENS)
    await join(ava, groupId)
    await join(ben, groupId)
    await send(ben, groupId, 'Fingers crossed')
    await burst(ava, groupId, '💛')

    await runDue(t, DUE)
    const recipient = (await pageOf(ava, groupId)).lastPayout!.name
    expect((await roomOf(ava, groupId))!.recipient!.name).toBe(recipient)
    // Chat carries on after the reveal.
    await send(ava, groupId, 'Congrats!')

    await runDue(t, CLOSES - 1_000)
    expect((await roomOf(ben, groupId))!.recipient!.name).toBe(recipient)
    expect(await messagesOf(ben, groupId)).toHaveLength(5)

    await runDue(t, CLOSES)
    const roundId = (await roundOne(t, groupId))._id
    for (const user of [ava, ben]) {
      expect(await roomOf(user, groupId)).toBeNull()
      expect(await messagesOf(user, groupId)).toBeNull()
      expect(await joinedOf(user, groupId)).toBeNull()
    }
    await expect(send(ava, groupId, 'late')).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
    await expect(burst(ava, groupId, '🎉')).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
    await expect(join(ava, groupId)).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
    expect(await t.run(async (ctx) => ctx.db.query('roomMessages').collect())).toEqual([])
    expect(await t.run(async (ctx) => presence.listRoom(ctx, roundId))).toEqual([])
    // Round 2's room waits for its own payout day.
    expect((await pageOf(ava, groupId)).room).toEqual({ open: false, opensAt: DUE + WEEK - ROOM_MS, closesAt: DUE + WEEK + ROOM_MS })
  })

  test('the room shuts at closing time, even before the job has closed it', async () => {
    const { t, ava, groupId } = await demoGroup()
    await runDue(t, DUE)
    vi.setSystemTime(CLOSES)
    expect(await roomOf(ava, groupId)).toBeNull()
    await expect(send(ava, groupId, 'hi')).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
  })
})

describe('members only', () => {
  test('anyone else can not see, join, chat or send bursts', async () => {
    const { t, ava, carol, groupId } = await demoGroup()
    await runDue(t, OPENS)
    await join(ava, groupId)
    await send(ava, groupId, 'hi')

    expect(await roomOf(carol, groupId)).toBeNull()
    expect(await messagesOf(carol, groupId)).toBeNull()
    expect(await joinedOf(carol, groupId)).toBeNull()
    await expect(join(carol, groupId)).rejects.toMatchObject({ data: { code: 'NOT_MEMBER' } })
    await expect(send(carol, groupId, 'hi')).rejects.toMatchObject({ data: { code: 'NOT_MEMBER' } })
    await expect(burst(carol, groupId, '🎉')).rejects.toMatchObject({ data: { code: 'NOT_MEMBER' } })
    expect(await roomOpenedFor(t, carol)).toEqual([])

    // Logged out.
    expect(await t.query(api.rooms.room, { groupId })).toBeNull()
    expect(await t.query(api.rooms.messages, { groupId })).toBeNull()
    expect(await t.query(api.rooms.joined, { groupId })).toBeNull()
    await expect(t.mutation(api.rooms.send, { groupId, text: 'hi' })).rejects.toMatchObject({ data: { code: 'NOT_SIGNED_IN' } })
    // Not a group ID.
    expect(await ava.as.query(api.rooms.room, { groupId: 'nope' })).toBeNull()

    expect((await joinedOf(ava, groupId))!.map((p) => p.name)).toEqual(['Ava'])
  })
})

describe('Advance Time', () => {
  test("one jump past two groups' payout deadlines opens and closes their rooms in date order", async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    await t.run(async (ctx) => {
      await ctx.db.patch('users', ava.userId, { isAdmin: true })
      await ctx.db.insert('appClock', { offsetMs: 0, deadlineMinuteOfDay: 11 * 60 + 45 })
    })
    const first = await startGroupOf(ava, [ben], { name: 'First' })
    // The second group's payout deadline is 5 minutes later.
    await t.run(async (ctx) => {
      const clock = await ctx.db.query('appClock').unique()
      await ctx.db.patch('appClock', clock!._id, { deadlineMinuteOfDay: 11 * 60 + 50 })
    })
    const second = await startGroupOf(ben, [ava], { name: 'Second' })
    const LATER = DUE + 5 * 60_000

    await ava.as.mutation(api.demo.advanceTime, { to: DUE + 60 * 60_000 })
    await drain(t)

    const { notifications, rounds } = await readAll(t)
    const events = notifications
      .filter((n) => n.userId === ben.userId && (n.kind === 'roomOpened' || n.kind === 'payoutAnnounced'))
      .sort((a, b) => a._creationTime - b._creationTime)
      .map((n) => [n.kind, n.params.group, n.at])
    // In the order they ran, each recorded at its own due time.
    expect(events).toEqual([
      ['roomOpened', 'First', DUE - ROOM_MS],
      ['roomOpened', 'Second', LATER - ROOM_MS],
      ['payoutAnnounced', 'First', DUE],
      ['payoutAnnounced', 'Second', LATER],
    ])
    // Both rooms have closed, and both round 2 rooms wait for their payout day.
    for (const groupId of [first, second]) {
      const [one, two] = rounds.filter((r) => r.groupId === groupId).sort((a, b) => a.number - b.number)
      expect([one.roomOpensAt, one.roomClosesAt]).toEqual([undefined, undefined])
      expect(two.roomOpensAt).toBe(two.dueAt - ROOM_MS)
      expect(await roomOf(ava, groupId)).toBeNull()
    }
  })

  test('a jump to 45 seconds before the payout deadline opens the room, ready to join', async () => {
    const t = newTest()
    const ava = await addUser(t, 'Ava', 50_000)
    const ben = await addUser(t, 'Ben', 50_000)
    await t.run(async (ctx) => {
      await ctx.db.patch('users', ava.userId, { isAdmin: true })
      await ctx.db.insert('appClock', { offsetMs: 0, deadlineMinuteOfDay: 11 * 60 + 45 })
    })
    const groupId = await startGroupOf(ava, [ben])
    await ava.as.mutation(api.demo.advanceTime, { to: DUE - 45_000 })
    await drain(t)
    expect(await roomOf(ben, groupId)).toMatchObject({ dueAt: DUE, recipient: null })
    expect(await roomOpenedFor(t, ben)).toMatchObject([{ at: OPENS }])
    await join(ben, groupId)
    await send(ben, groupId, 'Fingers crossed')
    expect(await messagesOf(ava, groupId)).toHaveLength(2)
  })
})
