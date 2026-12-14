import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { mutation, query } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { notificationKind } from './schema'

const SHOWN = 30

/** The bell: the latest notifications, and how many are unread. */
export const list = query({
  args: {},
  returns: v.object({
    unread: v.number(),
    items: v.array(
      v.object({
        id: v.id('notifications'),
        kind: notificationKind,
        params: v.record(v.string(), v.union(v.string(), v.number())),
        at: v.number(),
        read: v.boolean(),
      }),
    ),
  }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return { unread: 0, items: [] }
    const unread = await ctx.db
      .query('notifications')
      .withIndex('by_user_readAt', (q) => q.eq('userId', userId).eq('readAt', undefined))
      .collect()
    const latest = await ctx.db
      .query('notifications')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(SHOWN)
    return {
      unread: unread.length,
      items: latest.map((n) => ({ id: n._id, kind: n.kind, params: n.params, at: n.at, read: n.readAt !== undefined })),
    }
  },
})

export const markAllRead = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await requireUser(ctx)
    const unread = await ctx.db
      .query('notifications')
      .withIndex('by_user_readAt', (q) => q.eq('userId', user._id).eq('readAt', undefined))
      .collect()
    const readAt = await getNow(ctx)
    for (const notification of unread) await ctx.db.patch('notifications', notification._id, { readAt })
    return null
  },
})
