import i18n from '../i18n'

/** Whole cents as money in the user's language, for example $150.00. */
export function formatMoney(cents: number): string {
  return new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'USD' }).format(cents / 100)
}

/** A moment in the user's own time zone. The device only displays times. */
export function formatDateTime(ms: number, withSeconds = false): string {
  return new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: withSeconds ? 'medium' : 'short',
  }).format(new Date(ms))
}
