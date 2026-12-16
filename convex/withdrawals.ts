import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import { internalMutation, internalQuery, mutation, query } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { isFrozen } from './lib/debts'
import { getWallet, moveMoney } from './lib/money'
import { RETRY_MS } from './lib/withdrawals'
import { withdrawalStatus } from './schema'

// MH6 (Withdrawals), build spec section 4: the mutation lowers the wallet and
// records the withdrawal as Pending; withdrawalsActions.send sends it.

/**
 * Withdraws from the caller's wallet to the linked test bank account. Refused
 * while Frozen, for anything but $0.01 up to the wallet balance. Mutations run
 * one at a time per wallet, so two withdrawals at once can't both pass.
 */
export const withdraw = mutation({
  args: { amountCents: v.number() },
  returns: v.id('transfers'),
  handler: async (ctx, { amountCents }) => {
    const user = await requireUser(ctx)
    if (await isFrozen(ctx, user._id)) throw new ConvexError({ code: 'ACCOUNT_FROZEN' })
    if (!Number.isInteger(amountCents) || amountCents < 1) throw new ConvexError({ code: 'WITHDRAWAL_INVALID' })
    const wallet = await getWallet(ctx, user._id)
    if (amountCents > wallet.balanceCents) throw new ConvexError({ code: 'WITHDRAWAL_OVER_BALANCE' })
    const now = await getNow(ctx)
    const transferId = await ctx.db.insert('transfers', {
      userId: user._id,
      amountCents,
      status: 'pending',
      walletAfterCents: wallet.balanceCents - amountCents,
      createdAt: now,
      nextTryAt: Date.now() + RETRY_MS,
    })
    const moneyEntryId = await moveMoney(ctx, {
      kind: 'withdrawal',
      amountCents,
      at: now,
      from: { kind: 'wallet', userId: user._id },
      to: { kind: 'bank' },
      transferId,
    })
    await ctx.db.patch('transfers', transferId, { moneyEntryId })
    await ctx.scheduler.runAfter(0, internal.withdrawalsActions.send, { transferId })
    return transferId
  },
})

/** The caller's own withdrawal, for the withdraw screen and its receipt. */
export const status = query({
  args: { transferId: v.id('transfers') },
  returns: v.union(
    v.null(),
    v.object({
      status: withdrawalStatus,
      amountCents: v.number(),
      confirmationId: v.union(v.string(), v.null()),
      at: v.number(),
      walletAfterCents: v.number(),
    }),
  ),
  handler: async (ctx, { transferId }) => {
    const userId = await getAuthUserId(ctx)
    const transfer = await ctx.db.get('transfers', transferId)
    if (userId === null || !transfer || transfer.userId !== userId) return null
    return {
      status: transfer.status,
      amountCents: transfer.amountCents,
      confirmationId: transfer.stripeTransferId ?? null,
      at: transfer.createdAt,
      walletAfterCents: transfer.walletAfterCents,
    }
  },
})

/** What send needs, or null once the withdrawal isn't Pending (or is gone after a reset). */
export const toSend = internalQuery({
  args: { transferId: v.id('transfers') },
  returns: v.union(v.null(), v.object({ userId: v.id('users'), amountCents: v.number() })),
  handler: async (ctx, { transferId }) => {
    const transfer = await ctx.db.get('transfers', transferId)
    if (!transfer || transfer.status !== 'pending') return null
    return { userId: transfer.userId, amountCents: transfer.amountCents }
  },
})

/** Stripe made the transfer. Its ID is the receipt's confirmation ID. */
export const markComplete = internalMutation({
  args: { transferId: v.id('transfers'), stripeTransferId: v.string() },
  returns: v.null(),
  handler: async (ctx, { transferId, stripeTransferId }) => {
    const transfer = await ctx.db.get('transfers', transferId)
    if (!transfer || transfer.status !== 'pending') return null
    await ctx.db.patch('transfers', transferId, { status: 'complete', stripeTransferId })
    return null
  },
})

/** Stripe refused it: a new "Withdrawal returned" entry restores the wallet. */
export const markRefused = internalMutation({
  args: { transferId: v.id('transfers') },
  returns: v.null(),
  handler: async (ctx, { transferId }) => {
    const transfer = await ctx.db.get('transfers', transferId)
    if (!transfer || transfer.status !== 'pending') return null
    await ctx.db.patch('transfers', transferId, { status: 'refused' })
    await moveMoney(ctx, {
      kind: 'withdrawalReturned',
      amountCents: transfer.amountCents,
      at: await getNow(ctx),
      from: { kind: 'bank' },
      to: { kind: 'wallet', userId: transfer.userId },
      transferId,
    })
    return null
  },
})
