import { ConvexError, v } from 'convex/values'
import { internalMutation, internalQuery, mutation } from './_generated/server'
import { cardAutopayDue } from './lib/autopay'
import { cardToWallet } from './lib/cardPayments'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { getMembership } from './lib/groups'
import { currentRound, recordContribution } from './lib/rounds'
import { autopaySource } from './schema'

// SR1 (Autopay): the member's settings, and the database side of card
// autopay. The Stripe calls are in paymentsActions.ts.

/**
 * Turns autopay on or off in a group, with its source. Works while the group
 * is Active and before the current round's payout deadline. A card source
 * needs a saved card: the one chosen, or with none chosen, the one already
 * set, otherwise the newest.
 */
export const set = mutation({
  args: {
    groupId: v.id('groups'),
    on: v.boolean(),
    source: v.optional(autopaySource),
    cardId: v.optional(v.id('savedCards')),
  },
  returns: v.null(),
  handler: async (ctx, { groupId, on, source, cardId }) => {
    const user = await requireUser(ctx)
    const membership = await getMembership(ctx, groupId, user._id)
    const group = await ctx.db.get('groups', groupId)
    if (membership === null || group === null) throw new ConvexError({ code: 'NOT_MEMBER' })
    if (group.status !== 'active') throw new ConvexError({ code: 'GROUP_NOT_ACTIVE' })
    const round = await currentRound(ctx, groupId)
    if (round === null || (await getNow(ctx)) >= round.dueAt) throw new ConvexError({ code: 'DEADLINE_PASSED' })

    if (!on) {
      await ctx.db.patch('memberships', membership._id, { autopayOn: false })
      return null
    }
    const chosen = source ?? membership.autopaySource ?? 'wallet'
    if (chosen === 'wallet') {
      await ctx.db.patch('memberships', membership._id, { autopayOn: true, autopaySource: 'wallet' })
      return null
    }
    const cards = await ctx.db
      .query('savedCards')
      .withIndex('by_user', (q) => q.eq('userId', user._id))
      .collect()
    const card =
      cardId !== undefined
        ? cards.find((c) => c._id === cardId)
        : (cards.find((c) => c._id === membership.autopayCardId) ?? cards.at(-1))
    if (card === undefined) throw new ConvexError({ code: 'NO_SAVED_CARD' })
    await ctx.db.patch('memberships', membership._id, {
      autopayOn: true,
      autopaySource: chosen,
      autopayCardId: card._id,
    })
    return null
  },
})

/** The saved cards card autopay charges at a payout deadline, after the card check. */
export const cardCharges = internalQuery({
  args: { dueAt: v.number() },
  returns: v.array(
    v.object({
      contributionId: v.id('contributions'),
      userId: v.id('users'),
      amountCents: v.number(),
      stripeCustomerId: v.string(),
      stripePaymentMethodId: v.string(),
    }),
  ),
  handler: async (ctx, { dueAt }) => {
    const charges = []
    for (const { contribution, amountCents, card } of await cardAutopayDue(ctx, dueAt)) {
      const user = await ctx.db.get('users', contribution.userId)
      // A saved card is always on the user's Stripe customer.
      if (!user?.stripeCustomerId) throw new Error(`User ${contribution.userId} has a saved card but no Stripe customer`)
      charges.push({
        contributionId: contribution._id,
        userId: contribution.userId,
        amountCents,
        stripeCustomerId: user.stripeCustomerId,
        stripePaymentMethodId: card!.stripePaymentMethodId,
      })
    }
    return charges
  },
})

/**
 * Records a card autopay charge, once. Succeeded: the contribution is Paid at
 * the payout deadline's time, from the card, by autopay. Failed: the
 * contribution stays Unpaid, so it becomes Missed, and is never paid from the
 * wallet. A charge for a contribution that is somehow no longer Unpaid goes to
 * the member's wallet, like any late card payment.
 */
export const recordCharge = internalMutation({
  args: {
    contributionId: v.id('contributions'),
    stripePaymentIntentId: v.string(),
    succeeded: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { contributionId, stripePaymentIntentId, succeeded }) => {
    const known = await ctx.db
      .query('cardPayments')
      .withIndex('by_paymentIntent', (q) => q.eq('stripePaymentIntentId', stripePaymentIntentId))
      .unique()
    if (known !== null) return null
    const contribution = (await ctx.db.get('contributions', contributionId))!
    const group = (await ctx.db.get('groups', contribution.groupId))!
    const { dueAt } = (await ctx.db.get('rounds', contribution.roundId))!
    const cardPaymentId = await ctx.db.insert('cardPayments', {
      userId: contribution.userId,
      stripePaymentIntentId,
      purpose: 'contribution',
      amountCents: group.contributionCents,
      status: succeeded ? 'succeeded' : 'failed',
      autopay: true,
      groupId: group._id,
      contributionId,
      createdAt: dueAt,
    })
    if (!succeeded) return null
    if (contribution.status !== 'unpaid') {
      await cardToWallet(ctx, (await ctx.db.get('cardPayments', cardPaymentId))!, 'contribution', 'held', dueAt)
      return null
    }
    await recordContribution(ctx, contribution, { source: 'card', cardPaymentId, autopay: true }, dueAt)
    await ctx.db.patch('cardPayments', cardPaymentId, { outcome: 'paid' })
    return null
  },
})
