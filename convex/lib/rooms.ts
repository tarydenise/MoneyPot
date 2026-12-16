import { Presence } from '@convex-dev/presence'
import { ConvexError } from 'convex/values'
import { components } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { getNow } from './clock'
import { requireUser } from './currentUser'
import { getMembership, getMemberships } from './groups'
import { notify } from './notify'
import { roomClosesAt } from './time'

// SR6 (Announcement Room). One room per group per payout day: it opens 10
// minutes before the payout deadline and closes 10 minutes after, on
// MoneyPot's clock. The scheduled job opens and closes it (lib/events.ts).

// The newest messages a screen shows.
export const MESSAGES_SHOWN = 100

// The joined list. A presence room is a round's ID; its users are user IDs.
export const presence = new Presence<Id<'rounds'>, Id<'users'>>(components.presence)

/** Opens the room and tells every member. Recorded at the opening time, even when it runs late. */
export async function openRoom(ctx: MutationCtx, roundId: Id<'rounds'>, at: number) {
  const round = (await ctx.db.get('rounds', roundId))!
  const group = (await ctx.db.get('groups', round.groupId))!
  await ctx.db.patch('rounds', roundId, { roomOpensAt: undefined, roomClosesAt: roomClosesAt(round.dueAt) })
  for (const { userId } of await getMemberships(ctx, group._id)) {
    await notify(ctx, userId, 'roomOpened', at, { group: group.name, groupId: group._id, round: round.number })
  }
}

/** Closes the room: its chat, bursts, joined lines and joined list are deleted. */
export async function closeRoom(ctx: MutationCtx, roundId: Id<'rounds'>) {
  const messages = await ctx.db
    .query('roomMessages')
    .withIndex('by_round', (q) => q.eq('roundId', roundId))
    .collect()
  for (const { _id } of messages) await ctx.db.delete('roomMessages', _id)
  await presence.removeRoom(ctx, roundId)
  await ctx.db.patch('rounds', roundId, { roomClosesAt: undefined })
}

/** The group's open room (its round), or null. */
export async function openRoomOf(ctx: QueryCtx, groupId: Id<'groups'>, now: number) {
  const rounds = await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
    .collect()
  // The job closes it within seconds of closing time; it's shut from that moment.
  return rounds.find((r) => r.roomClosesAt !== undefined && now < r.roomClosesAt) ?? null
}

/** The open room's round, for a member of the group. Null for anyone else, or when no room is open. */
export async function memberRoom(ctx: QueryCtx, userId: Id<'users'> | null, groupId: Id<'groups'>) {
  if (userId === null || (await getMembership(ctx, groupId, userId)) === null) return null
  return await openRoomOf(ctx, groupId, await getNow(ctx))
}

/**
 * Every room call checks this: a logged-in member of the group, while its
 * room is open. Refuses everyone else.
 */
export async function requireOpenRoomMember(
  ctx: QueryCtx,
  groupId: Id<'groups'>,
): Promise<{ user: Doc<'users'>; round: Doc<'rounds'>; now: number }> {
  const user = await requireUser(ctx)
  if ((await getMembership(ctx, groupId, user._id)) === null) throw new ConvexError({ code: 'NOT_MEMBER' })
  const now = await getNow(ctx)
  const round = await openRoomOf(ctx, groupId, now)
  if (round === null) throw new ConvexError({ code: 'ROOM_CLOSED' })
  return { user, round, now }
}
