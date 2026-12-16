// Mountain Time date helpers, built on Intl (no date library).
// The payout deadline is a Mountain Time clock time (America/Denver, which
// follows daylight saving time), so every calculation goes through here.

export const MOUNTAIN_TZ = 'America/Denver'
export const MINUTE_MS = 60_000
export const DAY_MS = 24 * 60 * MINUTE_MS

/** A calendar date with no time zone. month is 1–12. */
export type CalendarDate = { year: number; month: number; day: number }

export type Frequency = 'weekly' | 'biweekly' | 'monthly'

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: MOUNTAIN_TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
})

/** The Mountain Time wall clock at a moment. */
export function mountainParts(ms: number) {
  const parts: Record<string, number> = {}
  for (const part of partsFormatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  }
}

/** The Mountain Time calendar date at a moment. */
export function mountainDate(ms: number): CalendarDate {
  const { year, month, day } = mountainParts(ms)
  return { year, month, day }
}

/** Minutes after Mountain Time midnight at a moment (seconds dropped). */
export function mountainMinuteOfDay(ms: number): number {
  const { hour, minute } = mountainParts(ms)
  return hour * 60 + minute
}

// How far Mountain Time is from UTC at a moment, in ms (negative: behind UTC).
function mountainOffsetMs(ms: number): number {
  const p = mountainParts(ms)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

/** The moment a Mountain Time date reaches a clock time (minutes after midnight). */
export function mountainToMs(date: CalendarDate, minuteOfDay: number): number {
  const wallAsUtc = Date.UTC(date.year, date.month - 1, date.day) + minuteOfDay * MINUTE_MS
  // Guess with the offset at the wall time, then correct once in case the
  // guess crossed a daylight saving change.
  let result = wallAsUtc - mountainOffsetMs(wallAsUtc)
  result = wallAsUtc - mountainOffsetMs(result)
  return result
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/** Adds months, landing on the month's last day when the month is shorter. */
export function addMonths(date: CalendarDate, months: number): CalendarDate {
  const index = date.year * 12 + (date.month - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  return { year, month, day: Math.min(date.day, daysInMonth(year, month)) }
}

/**
 * When round `roundNumber` is due: `roundNumber` periods after the start
 * date, at the payout deadline clock time. Monthly rounds keep the start's
 * day of the month, or use the month's last day when the month is shorter.
 */
export function payoutDueAt(
  startedAt: number,
  frequency: Frequency,
  roundNumber: number,
  deadlineMinuteOfDay: number,
): number {
  const start = mountainDate(startedAt)
  const date =
    frequency === 'monthly'
      ? addMonths(start, roundNumber)
      : addDays(start, roundNumber * (frequency === 'weekly' ? 7 : 14))
  return mountainToMs(date, deadlineMinuteOfDay)
}

export const REMINDER_DAYS = 2

/**
 * When members still Unpaid are reminded: 2 calendar days before the payout
 * day, at the payout deadline's Mountain Time clock time. Across a daylight
 * saving change that isn't exactly 48 hours.
 */
export function reminderAt(dueAt: number): number {
  return mountainToMs(addDays(mountainDate(dueAt), -REMINDER_DAYS), mountainMinuteOfDay(dueAt))
}

/**
 * SR2 (Payout Requests): when new requests close. One calendar day before the
 * payout day, at the payout deadline's Mountain Time clock time.
 */
export function requestCutoffAt(dueAt: number): number {
  return mountainToMs(addDays(mountainDate(dueAt), -1), mountainMinuteOfDay(dueAt))
}

/**
 * SR6 (Announcement Room): the room opens 10 minutes before the payout
 * deadline and closes 10 minutes after.
 */
export const ROOM_MS = 10 * MINUTE_MS
export const roomOpensAt = (dueAt: number) => dueAt - ROOM_MS
export const roomClosesAt = (dueAt: number) => dueAt + ROOM_MS
