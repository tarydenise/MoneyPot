import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { translationKeys } from './lib/languages'
import en from './locales/en/translation.json'
import to from './locales/to/translation.json'

// SR4 (Language Options): English and Tongan. On first open the browser's
// language is used if the app offers it, otherwise English. A choice is kept
// in this browser (localStorage) and, once logged in, on the account.
void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      to: { translation: to },
    },
    supportedLngs: ['en', 'to'],
    // to-TO is Tongan and en-US is English.
    load: 'languageOnly',
    fallbackLng: 'en',
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
    },
    interpolation: {
      // React already escapes values.
      escapeValue: false,
    },
    // Development build only: log each key that isn't in any translation file.
    saveMissing: import.meta.env.DEV,
    missingKeyHandler: (languages, _namespace, key) => {
      console.warn(`Missing translation: "${key}" (${languages.join(', ')})`)
    },
  })

// A key missing from just one file would quietly show English, so the
// development build also lists keys the two files don't share.
if (import.meta.env.DEV) {
  const enKeys = new Set(translationKeys(en))
  const toKeys = new Set(translationKeys(to))
  for (const key of enKeys) if (!toKeys.has(key)) console.warn(`Missing translation: "${key}" (to)`)
  for (const key of toKeys) if (!enKeys.has(key)) console.warn(`Missing translation: "${key}" (en)`)
}

// Screen readers and the browser read the page in the language on screen.
const setPageLanguage = (language: string) => document.documentElement.setAttribute('lang', language)
setPageLanguage(i18n.resolvedLanguage ?? 'en')
i18n.on('languageChanged', () => setPageLanguage(i18n.resolvedLanguage ?? 'en'))

export default i18n
