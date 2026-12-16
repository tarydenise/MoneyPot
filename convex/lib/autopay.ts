import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { getMembership } from './groups'
import { getWallet } from './money'
import { recordContribution, roundsDue } from './rounds'

// SR1 (Autopay) at the payout deadline (build spec sections 3, 4 and 5). The
// card check runs first, then card autopay in the action, then wallet autopay
// at pass 1 step 1 of the payout deadline's mutation.

type Step = {
  contribution: Doc<'contributions'>
  amountCents: number
  // missed: the chosen source can't pay, so the contribution becomes Missed.
  pay: 'wallet' | 'card' | 'missed'
  card?: Doc<'savedCards'>
}

/** The membership's autopay, when it's on. */
async function autopayOf(ctx: QueryCtx, contribution: Doc<'contributions'>) {
  const membership = await getMembership(ctx, contribution.groupId, contribution.userId)
  if (!membership?.autopayOn || membership.autopaySource === undefined) return null
  return { source: membership.autopaySource, cardId: membership.autopayCardId }
}

/**
 * True when autopay already tried the card and the charge failed. That
 * contribution is never paid from the wallet: it becomes Missed. A charge that
 * succeeded made the contribution Paid, so it isn't Unpaid any more.
 */
async function cardAutopayFailed(ctx: QueryCtx, contribution: Doc<'contributions'>) {
  const failed = await ctx.db
    .query('cardPayments')
    .withIndex('by_user_status', (q) => q.eq('userId', contribution.userId).eq('status', 'failed'))
    .collect()
  return failed.some((p) => p.autopay === true && p.contributionId === contribution._id)
}

const unpaidOf = async (ctx: QueryCtx, roundId: Id<'rounds'>) =>
  (
    await ctx.db
      .query('contributions')
      .withIndex('by_round', (q) => q.eq('roundId', roundId))
      .collect()
  ).filter((c) => c.status === 'unpaid')

/**
 * What autopay does with each Unpaid contribution due at a payout deadline.
 * Groups go in order of earliest start, then earliest creation, and each
 * member's wallet is counted down as it goes, so a wallet that covers only one
 * group pays the earlier one. "Wallet, then saved card" charges the card for
 * the full contribution when the wallet can't cover it.
 */
export async function autopayPlan(ctx: QueryCtx, dueAt: number): Promise<Step[]> {
  const wallets = new Map<Id<'users'>, number>()
  const steps: Step[] = []
  for (const { group, round } of await roundsDue(ctx, dueAt)) {
    const amountCents = group.contributionCents
    for (const contribution of await unpaidOf(ctx, round._id)) {
      const autopay = await autopayOf(ctx, contribution)
      if (autopay === null || (await cardAutopayFailed(ctx, contribution))) continue
      const step = { contribution, amountCents }
      const { userId } = contribution
      if (autopay.source !== 'card') {
        const left = wallets.get(userId) ?? (await getWallet(ctx, userId)).balanceCents
        if (left >= amountCents) {
          wallets.set(userId, left - amountCents)
          steps.push({ ...step, pay: 'wallet' })
          continue
        }
        if (autopay.source === 'wallet') {
          steps.push({ ...step, pay: 'missed' })
          continue
        }
      }
      const card = autopay.cardId && (await ctx.db.get('savedCards', autopay.cardId))
      if (card && card.userId === userId) steps.push({ ...step, pay: 'card', card })
      else steps.push({ ...step, pay: 'missed' })
    }
  }
  return steps
}

/** The contributions card autopay has to charge at a payout deadline. */
export async function cardAutopayDue(ctx: QueryCtx, dueAt: number) {
  return (await autopayPlan(ctx, dueAt)).filter((s) => s.pay === 'card')
}

/**
 * Pass 1 step 1: wallet autopay for one group. Each wallet is checked again
 * here, because it may have dropped since the action planned it (build check
 * 2): if it no longer covers the contribution, the contribution stays Unpaid
 * and becomes Missed at step 2. The card is never charged from here.
 */
export async function payWalletAutopay(ctx: MutationCtx, group: Doc<'groups'>, round: Doc<'rounds'>) {
  for (const contribution of await unpaidOf(ctx, round._id)) {
    const autopay = await autopayOf(ctx, contribution)
    if (autopay === null || autopay.source === 'card' || (await cardAutopayFailed(ctx, contribution))) continue
    if ((await getWallet(ctx, contribution.userId)).balanceCents < group.contributionCents) continue
    await recordContribution(ctx, contribution, { source: 'wallet', autopay: true }, round.dueAt)
  }
}
