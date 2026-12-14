import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import { internalMutation, query } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { checkCanPay, openCardPaymentOf, recordContribution } from './lib/rounds'
import { contributionStatus } from './schema'

/** What the pay screen shows, for the member who owes the contribution only. */
export const toPay = query({
  args: { contributionId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id('contributions'),
      status: contributionStatus,
      groupId: v.id('groups'),
      groupName: v.string(),
      amountCents: v.number(),
      groupBalanceCents: v.number(),
      round: v.number(),
      dueAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    const id = ctx.db.normalizeId('contributions', args.contributionId)
    const contribution = id && (await ctx.db.get('contributions', id))
    if (userId === null || !contribution || contribution.userId !== userId) return null
    const group = (await ctx.db.get('groups', contribution.groupId))!
    const round = (await ctx.db.get('rounds', contribution.roundId))!
    return {
      id: contribution._id,
      status: contribution.status,
      groupId: group._id,
      groupName: group.name,
      amountCents: group.contributionCents,
      groupBalanceCents: group.balanceCents,
      round: round.number,
      dueAt: round.dueAt,
    }
  },
})

/**
 * Pays a contribution from the caller's wallet. Called by
 * paymentsActions.payContributionFromWallet, which first closes the
 * contribution's open card payment. One opened since then is refused here, so
 * a member can't pay twice.
 */
export const payFromWallet = internalMutation({
  args: { contributionId: v.id('contributions') },
  returns: v.null(),
  handler: async (ctx, { contributionId }) => {
    const user = await requireUser(ctx)
    const now = await getNow(ctx)
    const { contribution } = await checkCanPay(ctx, contributionId, user._id, now)
    if ((await openCardPaymentOf(ctx, contribution)) !== null) throw new ConvexError({ code: 'CARD_PAYMENT_OPEN' })
    await recordContribution(ctx, contribution, { source: 'wallet' }, now)
    return null
  },
})
