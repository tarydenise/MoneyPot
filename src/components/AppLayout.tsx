import { useAuthActions } from '@convex-dev/auth/react'
import { useQuery } from 'convex/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { api } from '../../convex/_generated/api'
import { ClockProvider } from '../lib/clock'
import { formatMoney } from '../lib/format'
import { forgetTourStep } from '../lib/tour'
import Avatar from './Avatar'
import Button from './Button'
import HelpMenu from './HelpMenu'
import { PotLogo } from './Icons'
import LanguageMenu from './LanguageMenu'
import NotificationBell from './NotificationBell'
import Popover from './Popover'
import Spotlight from './Spotlight'

const TABS = [
  { to: '/dashboard', label: 'nav.dashboard' },
  { to: '/transactions', label: 'nav.history' },
]

/** The top bar over every logged-in screen, the app's clock, and the payout announcement. */
export default function AppLayout() {
  const { t, i18n } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useQuery(api.users.me)
  const [accountOpen, setAccountOpen] = useState(false)
  const { pathname } = useLocation()

  // SR4 (Language Options): the account's language wins at login, and a
  // choice saved in another tab or browser shows here too. This runs only when
  // the saved language itself changes, so a pick from the globe isn't undone
  // while it's still being saved.
  const savedLanguage = me?.language
  const lastSavedLanguage = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (savedLanguage === lastSavedLanguage.current) return
    lastSavedLanguage.current = savedLanguage
    if (savedLanguage !== undefined) void i18n.changeLanguage(savedLanguage)
  }, [savedLanguage, i18n])
  // A tour left open on the dashboard isn't resumed after going elsewhere.
  useEffect(() => {
    if (pathname !== '/dashboard') forgetTourStep()
  }, [pathname])

  return (
    <ClockProvider offsetMs={me?.clock.offsetMs}>
      <div className="min-h-screen">
        <header className="panel-teal text-white">
          <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 lg:px-8">
            <Link to="/dashboard" className="flex shrink-0 items-center gap-2 font-display text-xl font-bold" aria-label={t('app.name')}>
              <PotLogo className="size-10" />
              <span className="hidden sm:inline">{t('app.name')}</span>
            </Link>
            <nav className="hidden flex-1 justify-center gap-2 md:flex">
              {TABS.map(({ to, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `rounded-full px-5 py-2 font-semibold whitespace-nowrap ${isActive ? 'bg-white/20' : 'hover:bg-white/10'}`
                  }
                >
                  {t(label)}
                </NavLink>
              ))}
            </nav>
            {me && (
              <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-3">
                <span className="font-semibold">
                  <span className="sr-only">{t('dashboard.wallet')} </span>
                  {formatMoney(me.walletCents)}
                </span>
                <HelpMenu />
                <LanguageMenu saveToAccount />
                <NotificationBell />
                <Popover
                  open={accountOpen}
                  onOpenChange={setAccountOpen}
                  label={t('nav.account')}
                  buttonClassName="flex items-center gap-2 rounded-full hover:brightness-110 sm:bg-white/15 sm:pr-4"
                  button={
                    <>
                      <Avatar name={me.name} />
                      <span className="hidden max-w-32 truncate font-semibold sm:inline">{me.name}</span>
                    </>
                  }
                >
                  <p className="mb-3 font-semibold break-words">{me.name}</p>
                  {/* The top bar has no tabs on a phone. */}
                  <Link to="/transactions" onClick={() => setAccountOpen(false)} className="mb-3 block font-semibold hover:underline md:hidden">
                    {t('nav.history')}
                  </Link>
                  <Button className="w-full" onClick={() => {
                      forgetTourStep()
                      void signOut()
                    }}>
                    {t('nav.logOut')}
                  </Button>
                </Popover>
              </div>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 lg:px-8">
          <Outlet />
        </main>
        {me && <Spotlight />}
      </div>
    </ClockProvider>
  )
}
