import type { Doc } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'

// 11:45 AM Mountain Time, the payout deadline until Reset Demo sets T.
export const DEFAULT_DEADLINE_MINUTE_OF_DAY = 11 * 60 + 45

export type ClockSettings = Pick<Doc<'appClock'>, 'offsetMs' | 'deadlineMinuteOfDay'> &
  Partial<Pick<Doc<'appClock'>, 'lastResetAt' | 'tAt' | 'seedChargeId'>>

/** The single appClock row, or the defaults before the first seed. */
export async function getClockSettings(ctx: QueryCtx): Promise<ClockSettings> {
  const row = await ctx.db.query('appClock').first()
  return row ?? { offsetMs: 0, deadlineMinuteOfDay: DEFAULT_DEADLINE_MINUTE_OF_DAY }
}

/**
 * MoneyPot's "now": the Convex server clock plus the demo offset.
 * Every recorded time and deadline comes from here, never the device clock.
 */
export async function getNow(ctx: QueryCtx): Promise<number> {
  const { offsetMs } = await getClockSettings(ctx)
  return Date.now() + offsetMs
}
