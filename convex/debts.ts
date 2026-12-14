import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import { internalMutation, query } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { checkCanRepay, openCardRepaymentOf, owedCents, owedDebts, repayDebt } from './lib/debts'

/** The caller's Owed debts, oldest first. The amount is what's still owed. */
export const listMine = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id('debts'),
      creditorName: v.string(),
      groupName: v.string(),
      owedCents: v.number(),
      at: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return []
    const result = []
    for (const { debt, owedCents } of await owedDebts(ctx, userId)) {
      result.push({
        id: debt._id,
        creditorName: (await ctx.db.get('users', debt.creditorId))?.name ?? '',
        groupName: (await ctx.db.get('groups', debt.groupId))?.name ?? '',
        owedCents,
        at: debt.recordedAt,
      })
    }
    return result
  },
})

/** What the repay screen shows, for the debtor only. owedCents is 0 once it's repaid. */
export const toRepay = query({
  args: { debtId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id('debts'),
      creditorName: v.string(),
      groupName: v.string(),
      owedCents: v.number(),
      at: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    const id = ctx.db.normalizeId('debts', args.debtId)
    const debt = id && (await ctx.db.get('debts', id))
    if (userId === null || !debt || debt.debtorId !== userId) return null
    return {
      id: debt._id,
      creditorName: (await ctx.db.get('users', debt.creditorId))?.name ?? '',
      groupName: (await ctx.db.get('groups', debt.groupId))?.name ?? '',
      owedCents: await owedCents(ctx, debt),
      at: debt.recordedAt,
    }
  },
})

/**
 * Repays a debt in full from the caller's wallet. Called by
 * paymentsActions.repayDebtFromWallet, which first closes the debt's open card
 * payment. One opened since then is refused here, so nobody repays twice.
 */
export const repayFromWallet = internalMutation({
  args: { debtId: v.id('debts') },
  returns: v.null(),
  handler: async (ctx, { debtId }) => {
    const user = await requireUser(ctx)
    const { debt, owedCents } = await checkCanRepay(ctx, debtId, user._id)
    if ((await openCardRepaymentOf(ctx, debt)) !== null) throw new ConvexError({ code: 'CARD_PAYMENT_OPEN' })
    await repayDebt(ctx, debt, owedCents, { source: 'wallet' }, await getNow(ctx))
    return null
  },
})
