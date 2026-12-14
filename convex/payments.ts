import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, internalQuery, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { checkCanCreate, createGroup, isAtGroupLimit, joinGroup, joinProblem } from './lib/groups'
import { getWallet, moveMoney } from './lib/money'
import { checkCanPay, isPastDeadline, openCardPaymentOf, recordContribution } from './lib/rounds'
import { cardPaymentOutcome, cardPaymentStatus, groupDetails, paySource } from './schema'

// The database side of card payments. The Stripe calls are in paymentsActions.ts.

const payer = {
  userId: v.id('users'),
  email: v.string(),
  name: v.string(),
  stripeCustomerId: v.optional(v.string()),
}
const payerOf = (user: Doc<'users'>) => ({
  userId: user._id,
  email: user.email ?? '',
  name: user.name ?? '',
  stripeCustomerId: user.stripeCustomerId,
})

const openPayment = v.object({
  id: v.id('cardPayments'),
  stripePaymentIntentId: v.string(),
  groupDraft: v.optional(groupDetails),
})

/**
 * Before a new group's card payment opens: refuses bad details or a user at
 * the limit, so neither reaches Stripe. Returns the payer and any payment for
 * a new group they left open earlier.
 */
export const prepareCreate = internalQuery({
  args: { details: groupDetails },
  returns: v.object({ payer: v.object(payer), open: v.array(openPayment) }),
  handler: async (ctx, { details }) => {
    const user = await requireUser(ctx)
    await checkCanCreate(ctx, user._id, details)
    const open = await ctx.db
      .query('cardPayments')
      .withIndex('by_user_status', (q) => q.eq('userId', user._id).eq('status', 'open'))
      .collect()
    return {
      payer: payerOf(user),
      open: open
        .filter((p) => p.purpose === 'securityDeposit' && p.groupDraft !== undefined)
        .map((p) => ({ id: p._id, stripePaymentIntentId: p.stripePaymentIntentId, groupDraft: p.groupDraft })),
    }
  },
})

/** The same for joining a group, with the security deposit it takes. */
export const prepareJoin = internalQuery({
  args: { groupId: v.id('groups') },
  returns: v.object({ payer: v.object(payer), open: v.array(openPayment), amountCents: v.number() }),
  handler: async (ctx, { groupId }) => {
    const user = await requireUser(ctx)
    await checkCanJoin(ctx, groupId, user._id)
    const group = (await ctx.db.get('groups', groupId))!
    const open = await ctx.db
      .query('cardPayments')
      .withIndex('by_group_status', (q) => q.eq('groupId', groupId).eq('status', 'open'))
      .collect()
    return {
      payer: payerOf(user),
      open: open
        .filter((p) => p.purpose === 'securityDeposit' && p.userId === user._id)
        .map((p) => ({ id: p._id, stripePaymentIntentId: p.stripePaymentIntentId })),
      amountCents: group.contributionCents,
    }
  },
})

async function checkCanJoin(ctx: QueryCtx, groupId: Id<'groups'>, userId: Id<'users'>) {
  const code = await joinProblem(ctx, groupId, userId)
  if (code !== null) throw new ConvexError({ code })
}

/**
 * Records a security deposit payment opened at Stripe for joining a group.
 * Checks again, because the group may have started while Stripe answered.
 */
export const saveOpenJoin = internalMutation({
  args: { userId: v.id('users'), stripePaymentIntentId: v.string(), groupId: v.id('groups') },
  returns: v.id('cardPayments'),
  handler: async (ctx, { userId, stripePaymentIntentId, groupId }) => {
    await checkCanJoin(ctx, groupId, userId)
    const group = (await ctx.db.get('groups', groupId))!
    return await ctx.db.insert('cardPayments', {
      userId,
      stripePaymentIntentId,
      purpose: 'securityDeposit',
      amountCents: group.contributionCents,
      status: 'open',
      groupId,
      createdAt: await getNow(ctx),
    })
  },
})

/**
 * Before a contribution is paid by card or from the wallet: refuses one the
 * caller can't pay now, so it never reaches Stripe. Returns its open card
 * payment, if there is one.
 */
export const prepareContribution = internalQuery({
  args: { contributionId: v.id('contributions'), source: paySource },
  returns: v.object({ payer: v.object(payer), open: v.array(openPayment), amountCents: v.number() }),
  handler: async (ctx, { contributionId, source }) => {
    const user = await requireUser(ctx)
    const { contribution, group } = await checkCanPay(ctx, contributionId, user._id, await getNow(ctx))
    if (source === 'wallet' && (await getWallet(ctx, user._id)).balanceCents < group.contributionCents) {
      throw new ConvexError({ code: 'WALLET_TOO_LOW' })
    }
    const open = await openCardPaymentOf(ctx, contribution)
    return {
      payer: payerOf(user),
      open: open === null ? [] : [{ id: open._id, stripePaymentIntentId: open.stripePaymentIntentId }],
      amountCents: group.contributionCents,
    }
  },
})

/**
 * Records a contribution payment opened at Stripe. Checks again, because the
 * payout deadline may have passed or the contribution been paid meanwhile. A
 * contribution has one open card payment at most, so it can't be charged twice.
 */
export const saveOpenContribution = internalMutation({
  args: { userId: v.id('users'), stripePaymentIntentId: v.string(), contributionId: v.id('contributions') },
  returns: v.id('cardPayments'),
  handler: async (ctx, { userId, stripePaymentIntentId, contributionId }) => {
    const now = await getNow(ctx)
    const { contribution, group } = await checkCanPay(ctx, contributionId, userId, now)
    if ((await openCardPaymentOf(ctx, contribution)) !== null) throw new ConvexError({ code: 'CARD_PAYMENT_OPEN' })
    return await ctx.db.insert('cardPayments', {
      userId,
      stripePaymentIntentId,
      purpose: 'contribution',
      amountCents: group.contributionCents,
      status: 'open',
      groupId: group._id,
      contributionId,
      createdAt: now,
    })
  },
})

export const saveCustomer = internalMutation({
  args: { userId: v.id('users'), stripeCustomerId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, stripeCustomerId }) => {
    await ctx.db.patch('users', userId, { stripeCustomerId })
    return null
  },
})

/** Records a security deposit payment opened at Stripe for a new group. */
export const saveOpenCreate = internalMutation({
  args: { userId: v.id('users'), stripePaymentIntentId: v.string(), details: groupDetails },
  returns: v.id('cardPayments'),
  handler: async (ctx, { userId, stripePaymentIntentId, details }) =>
    await ctx.db.insert('cardPayments', {
      userId,
      stripePaymentIntentId,
      purpose: 'securityDeposit',
      amountCents: details.contributionCents,
      status: 'open',
      groupDraft: details,
      createdAt: await getNow(ctx),
    }),
})

export const markCancelled = internalMutation({
  args: { stripePaymentIntentId: v.string() },
  returns: v.null(),
  handler: async (ctx, { stripePaymentIntentId }) => {
    const payment = await findPayment(ctx, stripePaymentIntentId)
    if (payment?.status === 'open') await ctx.db.patch('cardPayments', payment._id, { status: 'cancelled' })
    return null
  },
})

async function findPayment(ctx: MutationCtx, stripePaymentIntentId: string) {
  return await ctx.db
    .query('cardPayments')
    .withIndex('by_paymentIntent', (q) => q.eq('stripePaymentIntentId', stripePaymentIntentId))
    .unique()
}

/**
 * Records a payment that succeeded at Stripe, exactly once: a repeated event
 * ID, or a payment already recorded, changes nothing. A payment MoneyPot
 * doesn't know (the seed charge, or one from before a reset) is ignored.
 */
export const recordSucceeded = internalMutation({
  args: {
    stripePaymentIntentId: v.string(),
    eventId: v.optional(v.string()),
    savedCard: v.optional(
      v.object({ stripePaymentMethodId: v.string(), brand: v.string(), last4: v.string() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { stripePaymentIntentId, eventId, savedCard }) => {
    if (eventId !== undefined) {
      const seen = await ctx.db
        .query('stripeEvents')
        .withIndex('by_eventId', (q) => q.eq('eventId', eventId))
        .first()
      if (seen !== null) return null
      await ctx.db.insert('stripeEvents', { eventId })
    }
    const payment = await findPayment(ctx, stripePaymentIntentId)
    if (payment === null || payment.status === 'succeeded') return null
    if (payment.purpose === 'contribution' && !(await settleContribution(ctx, payment))) return null
    await ctx.db.patch('cardPayments', payment._id, { status: 'succeeded' })
    if (savedCard !== undefined) await saveCard(ctx, payment.userId, savedCard)
    if (payment.purpose === 'securityDeposit') await settleSecurityDeposit(ctx, payment)
    return null
  },
})

async function saveCard(
  ctx: MutationCtx,
  userId: Id<'users'>,
  card: { stripePaymentMethodId: string; brand: string; last4: string },
) {
  const cards = await ctx.db
    .query('savedCards')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect()
  if (cards.some((c) => c.stripePaymentMethodId === card.stripePaymentMethodId)) return
  await ctx.db.insert('savedCards', { userId, ...card })
}

// The card was charged, so the money always lands somewhere: in the group, or
// in the user's wallet when they can't create or join it any more.
async function settleSecurityDeposit(ctx: MutationCtx, payment: Doc<'cardPayments'>) {
  const at = await getNow(ctx)
  const { _id: cardPaymentId, userId, amountCents, groupDraft } = payment

  if (groupDraft !== undefined && !(await isAtGroupLimit(ctx, userId))) {
    const groupId = await createGroup(ctx, userId, groupDraft, { source: 'card', cardPaymentId }, at)
    await ctx.db.patch('cardPayments', cardPaymentId, { groupId, outcome: 'created' })
    return
  }
  const user = await ctx.db.get('users', userId)
  if (payment.groupId !== undefined && user !== null && (await joinProblem(ctx, payment.groupId, userId)) === null) {
    await joinGroup(ctx, payment.groupId, user, { source: 'card', cardPaymentId }, at)
    await ctx.db.patch('cardPayments', cardPaymentId, { outcome: 'joined' })
    return
  }

  // Two entries in the user's own transaction history. No groupId: they never
  // became a member, so the group ledger doesn't show them.
  await moveMoney(ctx, {
    kind: 'securityDeposit',
    amountCents,
    at,
    from: { kind: 'card', userId },
    to: { kind: 'securityDeposit', userId },
    cardPaymentId,
  })
  await moveMoney(ctx, {
    kind: 'refund',
    amountCents,
    at,
    from: { kind: 'securityDeposit', userId },
    to: { kind: 'wallet', userId },
    cardPaymentId,
  })
  await ctx.db.patch('cardPayments', cardPaymentId, { outcome: 'toWallet' })
}

/**
 * Records a contribution paid by card. Returns false, changing nothing, when
 * Stripe's result arrives at or after the payout deadline: the card payment
 * stays open for the payout deadline's card check (build spec section 4).
 */
async function settleContribution(ctx: MutationCtx, payment: Doc<'cardPayments'>): Promise<boolean> {
  const now = await getNow(ctx)
  const contribution = (await ctx.db.get('contributions', payment.contributionId!))!
  if (contribution.status !== 'unpaid' || (await isPastDeadline(ctx, contribution, now))) {
    console.warn(`Contribution payment ${payment.stripePaymentIntentId} is held for the payout deadline card check.`)
    return false
  }
  await recordContribution(ctx, contribution, { source: 'card', cardPaymentId: payment._id }, now)
  await ctx.db.patch('cardPayments', payment._id, { outcome: 'paid' })
  return true
}

/** The caller's own card payment, watched by the pay screen until it's recorded. */
export const status = query({
  args: { cardPaymentId: v.id('cardPayments') },
  returns: v.union(
    v.null(),
    v.object({
      status: cardPaymentStatus,
      outcome: v.optional(cardPaymentOutcome),
      groupId: v.optional(v.id('groups')),
    }),
  ),
  handler: async (ctx, { cardPaymentId }) => {
    const userId = await getAuthUserId(ctx)
    const payment = await ctx.db.get('cardPayments', cardPaymentId)
    if (userId === null || payment === null || payment.userId !== userId) return null
    return { status: payment.status, outcome: payment.outcome, groupId: payment.groupId }
  },
})
