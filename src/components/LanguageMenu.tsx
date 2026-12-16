import { useMutation } from 'convex/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import { LANGUAGE_NAMES, type Language } from '../lib/languages'
import { CheckIcon, GlobeIcon } from './Icons'
import Popover from './Popover'

type Props = {
  /** Logged in: the choice is also saved to the account. */
  saveToAccount?: boolean
  /** Before login the globe shows the language's name beside it. */
  showName?: boolean
}

/** SR4 (Language Options): the globe icon and its list of languages. */
export default function LanguageMenu({ saveToAccount = false, showName = false }: Props) {
  const { t, i18n } = useTranslation()
  const setLanguage = useMutation(api.users.setLanguage)
  const [open, setOpen] = useState(false)
  const current = LANGUAGE_NAMES.find(({ code }) => code === i18n.resolvedLanguage) ?? LANGUAGE_NAMES[0]

  function choose(code: Language) {
    setOpen(false)
    void i18n.changeLanguage(code)
    if (saveToAccount) void setLanguage({ language: code })
  }

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label={t('nav.languageNow', { language: current.name })}
      buttonClassName={
        showName
          ? 'flex h-10 items-center gap-2 rounded-full border-2 border-gold/70 px-3 font-semibold hover:bg-white/10'
          : 'flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25'
      }
      button={
        <>
          <GlobeIcon className="size-5 shrink-0" />
          {showName && <span className="whitespace-nowrap">{current.name}</span>}
        </>
      }
    >
      <h2 className="px-2 text-xs font-semibold tracking-wider text-muted uppercase">{t('nav.language')}</h2>
      <ul className="mt-2 flex flex-col gap-1">
        {LANGUAGE_NAMES.map(({ code, name, english }) => {
          const selected = code === current.code
          return (
            <li key={code}>
              <button
                type="button"
                lang={code}
                aria-current={selected}
                onClick={() => choose(code)}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold ${
                  selected ? 'bg-unpaid-soft' : 'hover:bg-aqua'
                }`}
              >
                <span className="min-w-0 flex-1 break-words">
                  {name}
                  {english !== undefined && (
                    <span lang="en" className="ml-1 text-sm font-normal text-muted">
                      ({english})
                    </span>
                  )}
                </span>
                {selected && <CheckIcon className="size-4 shrink-0" />}
              </button>
            </li>
          )
        })}
      </ul>
    </Popover>
  )
}
