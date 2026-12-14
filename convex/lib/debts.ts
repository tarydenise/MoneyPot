import { ConvexError } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { closeAtStripe } from './cardPayments'
import { moveMoney } from './money'

// Debts and Frozen (MH7). A debt is never edited: what's still owed is its
// amount less its repayment entries.

export type DebtPayment = { source: 'wallet' } | { source: 'card'; cardPaymentId: Id<'cardPayments'> }

export async function owedCents(ctx: QueryCtx, debt: Doc<'debts'>): Promise<number> {
  const repayments = await ctx.db
    .query('moneyEntries')
    .withIndex('by_debt', (q) => q.eq('debtId', debt._id))
    .collect()
  return repayments.reduce((owed, entry) => owed - entry.amountCents, debt.amountCents)
}

/** The user's Owed debts from every group, oldest first, with what's still owed on each. */
export async function owedDebts(ctx: QueryCtx, userId: Id<'users'>) {
  const debts = await ctx.db
    .query('debts')
    .withIndex('by_debtor', (q) => q.eq('debtorId', userId))
    .collect()
  const owed = []
  for (const debt of debts) {
    const cents = await owedCents(ctx, debt)
    if (cents > 0) owed.push({ debt, owedCents: cents })
  }
  return owed
}

/** Frozen means the user has any Owed debt. It's never stored. */
export const isFrozen = async (ctx: QueryCtx, userId: Id<'users'>) => (await owedDebts(ctx, userId)).length > 0

/** Refuses a debt the user can't repay: not theirs, or already repaid. */
export async function checkCanRepay(ctx: QueryCtx, debtId: Id<'debts'>, userId: Id<'users'>) {
  const debt = await ctx.db.get('debts', debtId)
  if (debt === null || debt.debtorId !== userId) throw new ConvexError({ code: 'DEBT_NOT_FOUND' })
  const cents = await owedCents(ctx, debt)
  if (cents === 0) throw new ConvexError({ code: 'DEBT_REPAID' })
  return { debt, owedCents: cents }
}

/** The debt's open card payment, if it has one. There's never more than one. */
export async function openCardRepaymentOf(ctx: QueryCtx, debt: Doc<'debts'>) {
  const open = await ctx.db
    .query('cardPayments')
    .withIndex('by_user_status', (q) => q.eq('userId', debt.debtorId).eq('status', 'open'))
    .collect()
  return open.find((p) => p.debtId === debt._id) ?? null
}

/**
 * Moves a repayment into the creditor's wallet. A member repays in full; only
 * a pot can repay part. potRoundId is the round whose pot repays it.
 */
export async function repayDebt(
  ctx: MutationCtx,
  debt: Doc<'debts'>,
  amountCents: number,
  payment: DebtPayment,
  at: number,
  potRoundId?: Id<'rounds'>,
) {
  await moveMoney(ctx, {
    kind: 'debtRepayment',
    amountCents,
    at,
    from: { kind: payment.source, userId: debt.debtorId },
    to: { kind: 'wallet', userId: debt.creditorId },
    groupId: debt.groupId,
    roundId: potRoundId,
    debtId: debt._id,
    cardPaymentId: payment.source === 'card' ? payment.cardPaymentId : undefined,
  })
}

/**
 * Repays the recipient's debts from a pot already in their wallet, oldest
 * first and from any group, until the pot runs out. A card form still open for
 * one of them is closed, so it isn't paid twice.
 */
export async function repayFromPot(
  ctx: MutationCtx,
  recipientId: Id<'users'>,
  potCents: number,
  potRoundId: Id<'rounds'>,
  at: number,
) {
  let left = potCents
  for (const { debt, owedCents } of await owedDebts(ctx, recipientId)) {
    if (left === 0) return
    const amountCents = Math.min(left, owedCents)
    await repayDebt(ctx, debt, amountCents, { source: 'wallet' }, at, potRoundId)
    left -= amountCents
    const open = await openCardRepaymentOf(ctx, debt)
    if (open !== null) await closeAtStripe(ctx, [open])
  }
}
