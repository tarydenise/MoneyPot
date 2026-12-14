import { ConvexError, type Infer } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import type { moneySide } from '../schema'

type Side = { kind: Infer<typeof moneySide>; userId?: Id<'users'> }

type Movement = Pick<Doc<'moneyEntries'>, 'kind' | 'amountCents' | 'at'> &
  Partial<Pick<Doc<'moneyEntries'>, 'groupId' | 'roundId' | 'autopay' | 'debtId' | 'cardPaymentId' | 'transferId'>> & {
    from: Side
    to: Side
  }

export async function getWallet(ctx: QueryCtx, userId: Id<'users'>): Promise<Doc<'wallets'>> {
  const wallet = await ctx.db
    .query('wallets')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
  if (wallet === null) throw new Error(`User ${userId} has no wallet`)
  return wallet
}

/**
 * The only way money moves: writes one money entry and changes the wallets
 * and the group balance on its two sides, all in the caller's mutation.
 * Refuses with WALLET_TOO_LOW when the paying wallet can't cover it.
 */
export async function moveMoney(ctx: MutationCtx, { from, to, ...entry }: Movement): Promise<Id<'moneyEntries'>> {
  if (!Number.isInteger(entry.amountCents) || entry.amountCents <= 0) {
    throw new Error(`Money must move in whole cents above zero (${entry.amountCents})`)
  }
  for (const [side, change] of [
    [from, -entry.amountCents],
    [to, entry.amountCents],
  ] as const) {
    if (side.kind === 'wallet') {
      if (side.userId === undefined) throw new Error("A wallet side needs the wallet's user")
      const wallet = await getWallet(ctx, side.userId)
      const balanceCents = wallet.balanceCents + change
      if (balanceCents < 0) throw new ConvexError({ code: 'WALLET_TOO_LOW' })
      await ctx.db.patch('wallets', wallet._id, { balanceCents })
    }
    if (side.kind === 'group') {
      const group = entry.groupId && (await ctx.db.get('groups', entry.groupId))
      if (!group) throw new Error('A group side needs its group')
      await ctx.db.patch('groups', group._id, { balanceCents: group.balanceCents + change })
    }
  }
  return await ctx.db.insert('moneyEntries', {
    ...entry,
    fromKind: from.kind,
    fromUserId: from.userId,
    toKind: to.kind,
    toUserId: to.userId,
  })
}
