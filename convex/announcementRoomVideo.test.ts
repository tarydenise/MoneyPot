// SR6 (Announcement Room) video: the room token rules the server decides.
// Members only, only while the room is open, and each token expires when the
// room closes on MoneyPot's clock (also after Advance Time). The token is a
// ZEGOCLOUD token04 for the caller and the round's room, and the response
// never carries the server secret.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { resetStripe } from './fakeStripe.setup'
import { DAY_MS, ROOM_MS } from './lib/time'
import { addUser, drain, newTest, readAll, runDue, startGroupOf, type TestUser } from './testHelpers.setup'

vi.mock('stripe', async () => ({ default: (await import('./fakeStripe.setup')).FakeStripe }))

const APP_ID = 123456789
const SECRET = '0123456789abcdef0123456789abcdef'

const START = Date.parse('2026-12-16T22:00:00Z')
// Round 1 of a weekly group started at START: 11:45 AM Mountain, a week later.
const DUE = Date.parse('2026-12-23T18:45:00Z')
const OPENS = DUE - ROOM_MS
const CLOSES = DUE + ROOM_MS

beforeEach(() => {
  resetStripe()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
  vi.stubEnv('ZEGOCLOUD_APP_ID', String(APP_ID))
  vi.stubEnv('ZEGOCLOUD_SERVER_SECRET', SECRET)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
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

const tokenFor = (user: TestUser, groupId: Id<'groups'>) => user.as.action(api.video.roomToken, { groupId })

/** Reads a token04: the expire time outside the cipher, and the JSON inside it. */
async function openToken(token: string) {
  expect(token.startsWith('04')).toBe(true)
  const bytes = Uint8Array.from(atob(token.slice(2)), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const expire = Number(view.getBigInt64(0))
  const nonceLength = view.getUint16(8)
  const nonce = bytes.slice(10, 10 + nonceLength)
  const cipherLength = view.getUint16(10 + nonceLength)
  const cipherStart = 12 + nonceLength
  const cipher = bytes.slice(cipherStart, cipherStart + cipherLength)
  const mode = bytes[cipherStart + cipherLength]
  expect(bytes.length).toBe(cipherStart + cipherLength + 1)
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher)
  const body = JSON.parse(new TextDecoder().decode(plain)) as {
    app_id: number
    user_id: string
    nonce: number
    ctime: number
    expire: number
    payload: string
  }
  return { expire, nonceLength, mode, body, payload: JSON.parse(body.payload) as { room_id: string; privilege: object } }
}

const roundId = async (t: Awaited<ReturnType<typeof demoGroup>>['t'], groupId: Id<'groups'>, number: number) =>
  (await readAll(t)).rounds.find((r) => r.groupId === groupId && r.number === number)!._id

describe('who gets a room token', () => {
  test('refused before the room opens, even 1 second before', async () => {
    const { t, ava, groupId } = await demoGroup()
    await runDue(t, OPENS - 1_000)
    await expect(tokenFor(ava, groupId)).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
  })

  test('refused after the room closes', async () => {
    const { t, ava, groupId } = await demoGroup()
    await runDue(t, OPENS)
    await tokenFor(ava, groupId)
    await runDue(t, CLOSES)
    await expect(tokenFor(ava, groupId)).rejects.toMatchObject({ data: { code: 'ROOM_CLOSED' } })
  })

  test('refused for a non-member and for a visitor who is not logged in', async () => {
    const { t, carol, groupId } = await demoGroup()
    await runDue(t, OPENS)
    await expect(tokenFor(carol, groupId)).rejects.toMatchObject({ data: { code: 'NOT_MEMBER' } })
    await expect(t.action(api.video.roomToken, { groupId })).rejects.toMatchObject({ data: { code: 'NOT_SIGNED_IN' } })
  })

  test('refused with VIDEO_NOT_SET when a ZEGOCLOUD variable is missing', async () => {
    const { t, ava, groupId } = await demoGroup()
    await runDue(t, OPENS)
    vi.stubEnv('ZEGOCLOUD_SERVER_SECRET', '')
    await expect(tokenFor(ava, groupId)).rejects.toMatchObject({ data: { code: 'VIDEO_NOT_SET' } })
    vi.stubEnv('ZEGOCLOUD_SERVER_SECRET', SECRET)
    vi.stubEnv('ZEGOCLOUD_APP_ID', '')
    await expect(tokenFor(ava, groupId)).rejects.toMatchObject({ data: { code: 'VIDEO_NOT_SET' } })
  })
})

describe('the token', () => {
  test("a member's token admits them to this round's room, and the response has no secret", async () => {
    const { t, ava, ben, groupId } = await demoGroup()
    await runDue(t, OPENS)
    const room = await roundId(t, groupId, 1)
    for (const user of [ava, ben]) {
      const answer = await tokenFor(user, groupId)
      expect(answer).toMatchObject({ appId: APP_ID, roomId: room, userId: user.userId, userName: user.name })
      expect(JSON.stringify(answer)).not.toContain(SECRET)
      const { body, payload, nonceLength, mode, expire } = await openToken(answer.token)
      expect(body).toMatchObject({ app_id: APP_ID, user_id: user.userId })
      expect(payload).toEqual({ room_id: room, privilege: { 1: 1, 2: 1 }, stream_id_list: null })
      expect([nonceLength, mode]).toEqual([12, 1])
      expect(expire).toBe(body.expire)
    }
  })

  test("the next round's room has a different room ID", async () => {
    const { t, ava, groupId } = await demoGroup()
    await runDue(t, OPENS)
    const first = await tokenFor(ava, groupId)
    await runDue(t, CLOSES)
    await runDue(t, OPENS + 7 * DAY_MS)
    const second = await tokenFor(ava, groupId)
    expect(second.roomId).toBe(await roundId(t, groupId, 2))
    expect(second.roomId).not.toBe(first.roomId)
    expect((await openToken(second.token)).payload.room_id).toBe(second.roomId)
  })

  test('it expires when the room closes: 19 minutes for a member who joins a minute after it opens', async () => {
    const { t, ava, groupId } = await demoGroup()
    await runDue(t, OPENS)
    vi.setSystemTime(OPENS + 60_000)
    const { body } = await openToken((await tokenFor(ava, groupId)).token)
    expect(body.ctime).toBe((OPENS + 60_000) / 1000)
    expect(body.expire - body.ctime).toBe(19 * 60)
    expect(body.expire * 1000).toBe(CLOSES)
  })
})

describe('Advance Time', () => {
  test("after Advance Time, the token lasts until closing on MoneyPot's clock, not 20 minutes of real time", async () => {
    const { t, ava, groupId } = await demoGroup()
    await t.run(async (ctx) => {
      await ctx.db.patch('users', ava.userId, { isAdmin: true })
      await ctx.db.insert('appClock', { offsetMs: 0, deadlineMinuteOfDay: 11 * 60 + 45 })
    })
    // MoneyPot's clock jumps to 45 seconds before the payout deadline; the real clock stays at START.
    await ava.as.mutation(api.demo.advanceTime, { to: DUE - 45_000 })
    await drain(t)
    const { body } = await openToken((await tokenFor(ava, groupId)).token)
    const left = (CLOSES - (DUE - 45_000)) / 1000 // 10 minutes 45 seconds
    expect(body.ctime).toBe(Math.floor(Date.now() / 1000))
    expect(body.expire - body.ctime).toBe(left)
  })
})
