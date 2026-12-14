// The Mountain Time helpers behind the payout deadline and payout days.
import { describe, expect, test } from 'vitest'
import { addMonths, mountainMinuteOfDay, mountainToMs, payoutDueAt, reminderAt } from './lib/time'

const ELEVEN_45 = 11 * 60 + 45

describe('addMonths', () => {
  test('lands on the month\'s last day when the month is shorter', () => {
    expect(addMonths({ year: 2027, month: 1, day: 31 }, 1)).toEqual({ year: 2027, month: 2, day: 28 })
    expect(addMonths({ year: 2028, month: 1, day: 31 }, 1)).toEqual({ year: 2028, month: 2, day: 29 })
    expect(addMonths({ year: 2027, month: 3, day: 30 }, 1)).toEqual({ year: 2027, month: 4, day: 30 })
  })

  test('crosses years in both directions', () => {
    expect(addMonths({ year: 2026, month: 12, day: 23 }, 1)).toEqual({ year: 2027, month: 1, day: 23 })
    expect(addMonths({ year: 2027, month: 1, day: 15 }, -2)).toEqual({ year: 2026, month: 11, day: 15 })
  })
})

describe('Mountain Time', () => {
  test('11:45 AM is 18:45 UTC in winter (MST) and 17:45 UTC in summer (MDT)', () => {
    expect(mountainToMs({ year: 2026, month: 12, day: 16 }, ELEVEN_45)).toBe(Date.parse('2026-12-16T18:45:00Z'))
    expect(mountainToMs({ year: 2027, month: 7, day: 1 }, ELEVEN_45)).toBe(Date.parse('2027-07-01T17:45:00Z'))
  })

  test('payout days keep 11:45 AM Mountain on both sides of a daylight saving change', () => {
    // Weekly from Thursday Mar 4, 2027; daylight saving starts Sunday Mar 14.
    const start = mountainToMs({ year: 2027, month: 3, day: 4 }, ELEVEN_45)
    for (const round of [1, 2, 3]) {
      expect(mountainMinuteOfDay(payoutDueAt(start, 'weekly', round, ELEVEN_45))).toBe(ELEVEN_45)
    }
    expect(payoutDueAt(start, 'weekly', 1, ELEVEN_45)).toBe(Date.parse('2027-03-11T18:45:00Z'))
    expect(payoutDueAt(start, 'weekly', 2, ELEVEN_45)).toBe(Date.parse('2027-03-18T17:45:00Z'))
  })

  test('monthly payout days from the 31st fall on a shorter month\'s last day', () => {
    const start = mountainToMs({ year: 2027, month: 1, day: 31 }, ELEVEN_45)
    expect(payoutDueAt(start, 'monthly', 1, ELEVEN_45)).toBe(mountainToMs({ year: 2027, month: 2, day: 28 }, ELEVEN_45))
    expect(payoutDueAt(start, 'monthly', 2, ELEVEN_45)).toBe(mountainToMs({ year: 2027, month: 3, day: 31 }, ELEVEN_45))
    expect(payoutDueAt(start, 'monthly', 3, ELEVEN_45)).toBe(mountainToMs({ year: 2027, month: 4, day: 30 }, ELEVEN_45))
  })

  test('the 2-day reminder keeps the clock time across a daylight saving change', () => {
    const at = (day: number) => mountainToMs({ year: 2027, month: 3, day }, ELEVEN_45)
    expect(reminderAt(at(9))).toBe(at(7))
    // Daylight saving starts on Mar 14, so this one is 47 hours before.
    expect(reminderAt(at(15))).toBe(at(13))
    expect(at(15) - reminderAt(at(15))).toBe(47 * 3_600_000)
  })

  test('biweekly adds 14 days per round', () => {
    const start = mountainToMs({ year: 2026, month: 12, day: 16 }, ELEVEN_45)
    expect(payoutDueAt(start, 'biweekly', 1, ELEVEN_45)).toBe(mountainToMs({ year: 2026, month: 12, day: 30 }, ELEVEN_45))
  })
})
