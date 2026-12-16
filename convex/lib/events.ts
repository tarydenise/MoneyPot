import type { MutationCtx } from '../_generated/server'
import { cardAutopayDue } from './autopay'
import { cancelGroup } from './groups'
import { openCardContributions, runPayoutDeadline } from './payout'
import { closeRoom, openRoom } from './rooms'
import { sendReminders } from './rounds'
import { nextEvent, startCardCheck } from './schedule'

/**
 * Runs the events due by a moment (MoneyPot time), in date order. Each is
 * recorded at the time it was due, even when it runs late. Running an event
 * removes it from the list, so it can't run twice.
 *
 * Stops at a payout deadline: either Stripe has to be called first (open card
 * payments to check, or SR1 (Autopay) cards to charge), or it has just run.
 * cardsCheckedFor is the payout deadline whose Stripe step has just finished:
 * it runs now, even if a wallet has dropped since and would now need the card
 * (build check 2 leaves that contribution Missed). One mutation runs one
 * payout deadline at most. The caller then calls scheduleNextEvent, which
 * carries on right away when more is due.
 */
export async function runEventsUpTo(ctx: MutationCtx, until: number, cardsCheckedFor?: number) {
  for (;;) {
    const event = await nextEvent(ctx)
    if (event === null || event.at > until) return
    if (event.kind === 'payoutDeadline') {
      if (event.at !== cardsCheckedFor && (await needsStripe(ctx, event.at))) await startCardCheck(ctx, event.at)
      else await runPayoutDeadline(ctx, event.at)
      return
    }
    if (event.kind === 'autoCancel') await cancelGroup(ctx, event.groupId, event.at)
    else if (event.kind === 'reminder') await sendReminders(ctx, event.roundId, event.at)
    else if (event.kind === 'roomOpen') await openRoom(ctx, event.roundId, event.at)
    else await closeRoom(ctx, event.roundId)
  }
}

async function needsStripe(ctx: MutationCtx, dueAt: number) {
  return (await openCardContributions(ctx, dueAt)).length > 0 || (await cardAutopayDue(ctx, dueAt)).length > 0
}
