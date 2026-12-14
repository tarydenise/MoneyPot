import type { MutationCtx } from '../_generated/server'
import { cancelGroup } from './groups'
import { sendReminders } from './rounds'
import { nextEvent } from './schedule'

/**
 * Runs every event due by a moment (MoneyPot time), in date order. Each is
 * recorded at the time it was due, even when it runs late. Running an event
 * removes it from the list, so it can't run twice.
 */
export async function runEventsUpTo(ctx: MutationCtx, until: number) {
  for (;;) {
    const event = await nextEvent(ctx)
    if (event === null || event.at > until) return
    if (event.kind === 'autoCancel') await cancelGroup(ctx, event.groupId, event.at)
    else await sendReminders(ctx, event.roundId, event.at)
  }
}
