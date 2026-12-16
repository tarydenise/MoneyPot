// SR4 (Language Options): every language has every key, so no screen falls
// back to English or shows a raw key. Also checks dates in Tongan.
import i18next from 'i18next'
import { expect, test, vi } from 'vitest'
import { errorKey } from '../lib/errors'
import { translationKeys } from '../lib/languages'
import en from './en/translation.json'
import to from './to/translation.json'

// format.ts reads the app's i18n, which needs a browser page; use a plain one.
const i18n = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../i18n', () => ({ default: i18n.current }))

const value = (file: object, key: string) =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], file)
const placeholders = (text: string) => [...text.matchAll(/{{\s*(\w+)\s*}}|<\/?(\w+)>/g)].map((m) => m[0]).sort()

test('English and Tongan have exactly the same keys', () => {
  const enKeys = translationKeys(en)
  const toKeys = translationKeys(to)
  expect(toKeys.filter((key) => !enKeys.includes(key))).toEqual([])
  expect(enKeys.filter((key) => !toKeys.includes(key))).toEqual([])
})

test('no Tongan line is empty, and each keeps its placeholders and tags', () => {
  for (const key of translationKeys(en)) {
    const tongan = value(to, key)
    expect(typeof tongan, key).toBe('string')
    expect((tongan as string).trim(), key).not.toBe('')
    expect(placeholders(tongan as string), key).toEqual(placeholders(value(en, key) as string))
  }
})

test('every server error code has a line in both files', async () => {
  const { ConvexError } = await import('convex/values')
  const source = await import('../lib/errors?raw')
  const codes = [...(source.default as string).matchAll(/^\s+([A-Z_]+): '/gm)].map((m) => m[1])
  expect(codes.length).toBeGreaterThan(30)
  for (const code of codes) {
    const key = errorKey(new ConvexError({ code }))
    expect(key, code).not.toBe('errors.generic')
    expect(typeof value(en, key), key).toBe('string')
    expect(typeof value(to, key), key).toBe('string')
  }
})

test('dates use Tongan month and weekday names, day first; money is the same in both', async () => {
  const instance = i18next.createInstance()
  await instance.init({
    lng: 'to',
    fallbackLng: 'en',
    resources: { en: { translation: en }, to: { translation: to } },
    interpolation: { escapeValue: false },
  })
  i18n.current = instance
  vi.stubEnv('TZ', 'America/Denver')
  const format = await import('../lib/format')
  // Friday, December 4, 2026, 7:00 PM in Denver.
  const at = Date.UTC(2026, 11, 5, 2, 0)

  expect(format.formatDay(at)).toBe('4 Tīs')
  expect(format.formatPayoutTime(at)).toMatch(/^Fal, 4 Tīs, 7:00\sPM MST$/)
  expect(format.formatDateTime(at)).toMatch(/^4 Tīs 2026, 7:00\sPM$/)
  expect(format.formatMoney(15_000)).toBe('$150.00')

  await instance.changeLanguage('en')
  expect(format.formatDay(at)).toBe('Dec 4')
  expect(format.formatPayoutTime(at)).toMatch(/^Fri, Dec 4, 7:00\sPM MST$/)
  expect(format.formatDateTime(at, true)).toMatch(/^Dec 4, 2026, 7:00:00\sPM$/)
  expect(format.formatMoney(15_000)).toBe('$150.00')
  vi.unstubAllEnvs()
})
