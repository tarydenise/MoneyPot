import i18n from '../i18n'

/** Whole cents as money in the user's language, for example $150.00. */
export function formatMoney(cents: number): string {
  return new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'USD' }).format(cents / 100)
}

/** Whole dollars without cents, for example $50. Contributions are always whole dollars. */
export function formatDollars(cents: number): string {
  return new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(cents / 100)
}

/** A moment in the user's own time zone. The device only displays times. */
export function formatDateTime(ms: number, withSeconds = false): string {
  return new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: withSeconds ? 'medium' : 'short',
  }).format(new Date(ms))
}

/** The time left as minutes and seconds, for example 01:36. */
export function formatCountdown(ms: number): string {
  const seconds = Math.ceil(ms / 1_000)
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

/** A short date, for example Dec 9. */
export function formatDay(ms: number): string {
  return new Intl.DateTimeFormat(i18n.language, { month: 'short', day: 'numeric' }).format(new Date(ms))
}

/** A payout day and time, for example Fri, Dec 4, 7:00 PM MST. */
export function formatPayoutTime(ms: number): string {
  return new Intl.DateTimeFormat(i18n.language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(ms))
}
