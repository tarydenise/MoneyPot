import i18n from '../i18n'

// SR4 (Language Options): every amount is USD, so money is $150.00 in every
// language. Dates use the user's time zone with en-US numbers and times, and
// take month and weekday names and their order from the translation file,
// because most browsers have no Tongan date format.
const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const DOLLARS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Whole cents as money, for example $150.00. */
export function formatMoney(cents: number): string {
  return MONEY.format(cents / 100)
}

/** Whole dollars without cents, for example $50. Contributions are always whole dollars. */
export function formatDollars(cents: number): string {
  return DOLLARS.format(cents / 100)
}

/** The pieces of a moment in the user's own time zone, named in the language on screen. */
function dateParts(ms: number, withSeconds = false) {
  const date = new Date(ms)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      timeZoneName: 'short',
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  )
  const months = i18n.t('dates.months', { returnObjects: true }) as string[]
  const weekdays = i18n.t('dates.weekdays', { returnObjects: true }) as string[]
  return {
    weekday: weekdays[WEEKDAYS.indexOf(parts.weekday)],
    month: months[Number(parts.month) - 1],
    day: parts.day,
    year: parts.year,
    zone: parts.timeZoneName,
    time: new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      ...(withSeconds && { second: '2-digit' }),
    }).format(date),
  }
}

/** A moment in the user's own time zone, for example Dec 4, 2026, 7:00 PM. The device only displays times. */
export function formatDateTime(ms: number, withSeconds = false): string {
  return i18n.t('dates.dateTime', dateParts(ms, withSeconds))
}

/** The time left as minutes and seconds, for example 01:36. */
export function formatCountdown(ms: number): string {
  const seconds = Math.ceil(ms / 1_000)
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

/** A short date, for example Dec 9. */
export function formatDay(ms: number): string {
  return i18n.t('dates.day', dateParts(ms))
}

/** A payout day and time, for example Fri, Dec 4, 7:00 PM MST. */
export function formatPayoutTime(ms: number): string {
  return i18n.t('dates.payoutTime', dateParts(ms))
}
