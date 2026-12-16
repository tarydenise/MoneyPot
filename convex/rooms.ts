import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import type { Id } from './_generated/dataModel'
import { internalQuery, mutation, query, type QueryCtx } from './_generated/server'
import { BURSTS, BURSTS_PER_SECOND, CHAT_MAX } from './lib/roomRules'
import { MESSAGES_SHOWN, memberRoom, presence, requireOpenRoomMember } from './lib/rooms'

// SR6 (Announcement Room). Only members of the group can join, read, chat or
// send bursts, and only while the room is open. Every query returns null for
// anyone else; every mutation refuses them.

// Heartbeats from the room screen, in milliseconds. A member drops off the
// joined list 2.5 heartbeats after their screen stops sending them.
const HEARTBEAT_MIN_MS = 5_000
const HEARTBEAT_MAX_MS = 30_000

const nameOf = async (ctx: QueryCtx, userId: Id<'users'>) => (await ctx.db.get('users', userId))?.name ?? ''

/** The group's open room: its payout deadline (for the countdown), closing time and, once announced, the recipient. */
export const room = query({
  args: { groupId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      roundId: v.id('rounds'),
      round: v.number(),
      groupName: v.string(),
      dueAt: v.number(),
      closesAt: v.number(),
      recipient: v.union(v.null(), v.object({ id: v.id('users'), name: v.string() })),
    }),
  ),
  handler: async (ctx, args) => {
    const groupId = ctx.db.normalizeId('groups', args.groupId)
    if (groupId === null) return null
    const round = await memberRoom(ctx, await getAuthUserId(ctx), groupId)
    if (round === null) return null
    const group = (await ctx.db.get('groups', groupId))!
    return {
      roundId: round._id,
      round: round.number,
      groupName: group.name,
      dueAt: round.dueAt,
      closesAt: round.roomClosesAt!,
      recipient: round.recipientId === undefined ? null : { id: round.recipientId, name: await nameOf(ctx, round.recipientId) },
    }
  },
})

/** The room's newest chat messages, bursts and joined lines, oldest first. */
export const messages = query({
  args: { groupId: v.string() },
  returns: v.union(
    v.null(),
    v.array(
      v.object({
        id: v.id('roomMessages'),
        kind: v.union(v.literal('chat'), v.literal('emoji'), v.literal('joined')),
        text: v.string(),
        at: v.number(),
        userId: v.id('users'),
        name: v.string(),
      }),
    ),
  ),
  handler: async (ctx, args) => {
    const groupId = ctx.db.normalizeId('groups', args.groupId)
    if (groupId === null) return null
    const round = await memberRoom(ctx, await getAuthUserId(ctx), groupId)
    if (round === null) return null
    const newest = await ctx.db
      .query('roomMessages')
      .withIndex('by_round', (q) => q.eq('roundId', round._id))
      .order('desc')
      .take(MESSAGES_SHOWN)
    const names = new Map<Id<'users'>, string>()
    const shown = []
    for (const m of newest.reverse()) {
      if (!names.has(m.userId)) names.set(m.userId, await nameOf(ctx, m.userId))
      shown.push({ id: m._id, kind: m.kind, text: m.text, at: m.at, userId: m.userId, name: names.get(m.userId)! })
    }
    return shown
  },
})

/** The joined list: members with the room open on a screen right now, the caller first. */
export const joined = query({
  args: { groupId: v.string() },
  returns: v.union(v.null(), v.array(v.object({ id: v.id('users'), name: v.string(), isMe: v.boolean() }))),
  handler: async (ctx, args) => {
    const groupId = ctx.db.normalizeId('groups', args.groupId)
    const userId = await getAuthUserId(ctx)
    if (groupId === null) return null
    const round = await memberRoom(ctx, userId, groupId)
    if (round === null) return null
    const online = await presence.listRoom(ctx, round._id, true)
    const people = []
    for (const { userId: id } of online) people.push({ id, name: await nameOf(ctx, id), isMe: id === userId })
    return people.sort((a, b) => Number(b.isMe) - Number(a.isMe))
  },
})

/** A chat message: 1–200 characters once trimmed. */
export const send = mutation({
  args: { groupId: v.id('groups'), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { groupId, text }) => {
    const { user, round, now } = await requireOpenRoomMember(ctx, groupId)
    const trimmed = text.trim()
    if (trimmed.length === 0 || trimmed.length > CHAT_MAX) throw new ConvexError({ code: 'CHAT_INVALID' })
    await ctx.db.insert('roomMessages', { groupId, roundId: round._id, userId: user._id, kind: 'chat', text: trimmed, at: now })
    return null
  },
})

/**
 * An emoji burst: one of the five. A member can tap as fast as they like;
 * anything over 5 a second is quietly dropped, with no error.
 */
export const burst = mutation({
  args: { groupId: v.id('groups'), emoji: v.string() },
  returns: v.null(),
  handler: async (ctx, { groupId, emoji }) => {
    const { user, round, now } = await requireOpenRoomMember(ctx, groupId)
    if (!(BURSTS as readonly string[]).includes(emoji)) throw new ConvexError({ code: 'BURST_INVALID' })
    const lastSecond = await ctx.db
      .query('roomMessages')
      .withIndex('by_round_user_kind', (q) =>
        q.eq('roundId', round._id).eq('userId', user._id).eq('kind', 'emoji').gt('at', now - 1_000),
      )
      .take(BURSTS_PER_SECOND)
    if (lastSecond.length >= BURSTS_PER_SECOND) return null
    await ctx.db.insert('roomMessages', { groupId, roundId: round._id, userId: user._id, kind: 'emoji', text: emoji, at: now })
    return null
  },
})

/**
 * Keeps the member on the joined list while the room screen is open. The
 * user comes from the login, never the screen. The first heartbeat in a room
 * adds the member's joined line to the chat. Returns the token that takes
 * this screen off the list.
 */
export const heartbeat = mutation({
  args: { groupId: v.id('groups'), sessionId: v.string(), interval: v.number() },
  returns: v.string(),
  handler: async (ctx, { groupId, sessionId, interval }) => {
    const { user, round, now } = await requireOpenRoomMember(ctx, groupId)
    const every = Math.min(Math.max(interval, HEARTBEAT_MIN_MS), HEARTBEAT_MAX_MS)
    // A session ID belongs to one room and user, so a reused one can't be borrowed.
    const { sessionToken } = await presence.heartbeat(ctx, round._id, user._id, `${round._id}:${user._id}:${sessionId}`, every)
    const joinedBefore = await ctx.db
      .query('roomMessages')
      .withIndex('by_round_user_kind', (q) => q.eq('roundId', round._id).eq('userId', user._id).eq('kind', 'joined'))
      .first()
    if (joinedBefore === null) {
      await ctx.db.insert('roomMessages', { groupId, roundId: round._id, userId: user._id, kind: 'joined', text: '', at: now })
    }
    return sessionToken
  },
})

/**
 * Takes a screen off the joined list (Leave, closing the tab). No login check:
 * the browser may send it as the page closes, and only that screen has the token.
 */
export const disconnect = mutation({
  args: { sessionToken: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionToken }) => {
    await presence.disconnect(ctx, sessionToken)
    return null
  },
})

/**
 * Video: who may get a room token, and for how long. The same rules as chat:
 * a logged-in member, while the room is open on MoneyPot's clock. msLeft is
 * the time before the room closes on that clock, so after Advance Time a
 * token still ends at closing.
 */
export const videoAccess = internalQuery({
  args: { groupId: v.id('groups') },
  returns: v.object({ roomId: v.string(), userId: v.string(), userName: v.string(), msLeft: v.number() }),
  handler: async (ctx, { groupId }) => {
    const { user, round, now } = await requireOpenRoomMember(ctx, groupId)
    return { roomId: round._id, userId: user._id, userName: user.name ?? '', msLeft: round.roomClosesAt! - now }
  },
})
