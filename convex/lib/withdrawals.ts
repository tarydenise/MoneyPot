import { internal } from '../_generated/api'
import type { MutationCtx } from '../_generated/server'

// How long a Pending withdrawal waits before the safety check tries it again.
export const RETRY_MS = 60_000

/**
 * Runs from the every-minute safety check. A withdrawal that's still Pending
 * once its nextTryAt has passed is sent again, with the same idempotency key,
 * until Stripe says Complete or Refused. Real server time, like the job.
 */
export async function retryPendingWithdrawals(ctx: MutationCtx) {
  const now = Date.now()
  const due = await ctx.db
    .query('transfers')
    .withIndex('by_status_nextTryAt', (q) => q.eq('status', 'pending').lte('nextTryAt', now))
    .collect()
  for (const transfer of due) {
    await ctx.db.patch('transfers', transfer._id, { nextTryAt: now + RETRY_MS })
    await ctx.scheduler.runAfter(0, internal.withdrawalsActions.send, { transferId: transfer._id })
  }
}
