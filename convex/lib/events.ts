import type { MutationCtx } from '../_generated/server'
import { cancelGroup } from './groups'
import { openCardContributions, runPayoutDeadline } from './payout'
import { sendReminders } from './rounds'
import { nextEvent, startCardCheck } from './schedule'

/**
 * Runs the events due by a moment (MoneyPot time), in date order. Each is
 * recorded at the time it was due, even when it runs late. Running an event
 * removes it from the list, so it can't run twice.
 *
 * Stops at a payout deadline: either its card payments have to be checked at
 * Stripe first, or it has just run. One mutation runs one payout deadline at
 * most. The caller then calls scheduleNextEvent, which carries on right away
 * when more is due.
 */
export async function runEventsUpTo(ctx: MutationCtx, until: number) {
  for (;;) {
    const event = await nextEvent(ctx)
    if (event === null || event.at > until) return
    if (event.kind === 'payoutDeadline') {
      const open = await openCardContributions(ctx, event.at)
      if (open.length > 0) await startCardCheck(ctx, event.at)
      else await runPayoutDeadline(ctx, event.at)
      return
    }
    if (event.kind === 'autoCancel') await cancelGroup(ctx, event.groupId, event.at)
    else await sendReminders(ctx, event.roundId, event.at)
  }
}
