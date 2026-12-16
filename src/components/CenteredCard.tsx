import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { PotLogo } from './Icons'
import LanguageMenu from './LanguageMenu'

/** The logged-out screens: a top bar with the globe, then one white card in the middle of the page. */
export default function CenteredCard({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-screen flex-col">
      <header className="panel-teal text-white">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 lg:px-8">
          <Link to="/" className="flex shrink-0 items-center gap-2 font-display text-xl font-bold" aria-label={t('app.name')}>
            <PotLogo className="size-10" />
            <span>{t('app.name')}</span>
          </Link>
          <div className="ml-auto">
            <LanguageMenu showName />
          </div>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border-2 border-outline bg-white p-6 sm:p-8">{children}</div>
      </main>
    </div>
  )
}
