// SR4 (Language Options): the languages the app offers, each by its own name
// with the English name beside it. These names are the same in every language.
import type { LANGUAGES } from '../../convex/schema'

export type Language = (typeof LANGUAGES)[number]

export const LANGUAGE_NAMES: { code: Language; name: string; english?: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'to', name: 'Lea faka-Tonga', english: 'Tongan' },
]

export function isLanguage(value: unknown): value is Language {
  return LANGUAGE_NAMES.some(({ code }) => code === value)
}

/** The flat key list of a translation file, for example "auth.email". */
export function translationKeys(file: object, prefix = ''): string[] {
  return Object.entries(file).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null ? translationKeys(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  )
}
