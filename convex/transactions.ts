import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { query } from './_generated/server'
import { moneyEntryKind, moneySide, withdrawalStatus } from './schema'

/**
 * The caller's transaction history, newest first: their own money entries
 * only. Money into their wallet is incoming, with the wallet as its source.
 * Money they paid shows what it was paid from: card, wallet or security deposit.
 * A withdrawal carries its status, read from its transfer record.
 */
export const listMine = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id('moneyEntries'),
      kind: moneyEntryKind,
      amountCents: v.number(),
      incoming: v.boolean(),
      source: moneySide,
      groupName: v.union(v.string(), v.null()),
      at: v.number(),
      // Paid by SR1 (Autopay).
      autopay: v.boolean(),
      withdrawalStatus: v.optional(withdrawalStatus),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return []
    const paid = await ctx.db
      .query('moneyEntries')
      .withIndex('by_fromUser', (q) => q.eq('fromUserId', userId))
      .collect()
    const received = await ctx.db
      .query('moneyEntries')
      .withIndex('by_toUser', (q) => q.eq('toUserId', userId))
      .collect()
    // Paying a security deposit, for example, is the same user on both sides.
    const entries = [...new Map([...paid, ...received].map((e) => [e._id, e])).values()].sort(
      (a, b) => b.at - a.at || b._creationTime - a._creationTime,
    )
    const result = []
    for (const entry of entries) {
      const incoming = entry.toKind === 'wallet' && entry.toUserId === userId
      const group = entry.groupId && (await ctx.db.get('groups', entry.groupId))
      const transfer = entry.kind === 'withdrawal' && entry.transferId && (await ctx.db.get('transfers', entry.transferId))
      result.push({
        id: entry._id,
        kind: entry.kind,
        amountCents: entry.amountCents,
        incoming,
        source: incoming ? entry.toKind : entry.fromKind,
        groupName: group ? group.name : null,
        at: entry.at,
        autopay: entry.autopay === true,
        ...(transfer ? { withdrawalStatus: transfer.status } : {}),
      })
    }
    return result
  },
})
