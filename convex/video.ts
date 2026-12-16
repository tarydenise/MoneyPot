import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import { action } from './_generated/server'
import { buildToken04 } from './lib/zegoToken'

type RoomToken = { appId: number; token: string; roomId: string; userId: string; userName: string }

/**
 * SR6 (Announcement Room) video: a ZEGOCLOUD room token, only for a member
 * of the group and only while its room is open. It expires when the room
 * closes on MoneyPot's clock. The room ID is the round's ID, chosen here and
 * never shown. The server secret stays in Convex; only the app ID (not a
 * secret) goes to the browser.
 */
export const roomToken = action({
  args: { groupId: v.id('groups') },
  returns: v.object({ appId: v.number(), token: v.string(), roomId: v.string(), userId: v.string(), userName: v.string() }),
  handler: async (ctx, { groupId }): Promise<RoomToken> => {
    const access: { roomId: string; userId: string; userName: string; msLeft: number } = await ctx.runQuery(
      internal.rooms.videoAccess,
      { groupId },
    )
    const appId = Number(process.env.ZEGOCLOUD_APP_ID)
    const secret = process.env.ZEGOCLOUD_SERVER_SECRET
    if (!Number.isInteger(appId) || appId <= 0 || !secret) throw new ConvexError({ code: 'VIDEO_NOT_SET' })
    const token = await buildToken04({
      appId,
      secret,
      userId: access.userId,
      roomId: access.roomId,
      seconds: Math.max(1, Math.ceil(access.msLeft / 1000)),
      now: Date.now(),
    })
    return { appId, token, roomId: access.roomId, userId: access.userId, userName: access.userName }
  },
})
