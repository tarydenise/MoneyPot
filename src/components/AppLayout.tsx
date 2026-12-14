import { useAuthActions } from '@convex-dev/auth/react'
import { useQuery } from 'convex/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Outlet } from 'react-router'
import { api } from '../../convex/_generated/api'
import Avatar from './Avatar'
import Button from './Button'
import ChangingMoney from './ChangingMoney'
import { PotLogo } from './Icons'
import NotificationBell from './NotificationBell'
import Popover from './Popover'

/** The top bar over every logged-in screen. */
export default function AppLayout() {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useQuery(api.users.me)
  const [accountOpen, setAccountOpen] = useState(false)

  return (
    <div className="min-h-screen">
      <header className="panel-teal text-white">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 lg:px-8">
          <Link to="/dashboard" className="flex shrink-0 items-center gap-2 font-display text-xl font-bold" aria-label={t('app.name')}>
            <PotLogo className="size-10" />
            <span className="hidden sm:inline">{t('app.name')}</span>
          </Link>
          <nav className="hidden flex-1 justify-center md:flex">
            <NavLink
              to="/dashboard"
              className={({ isActive }) => `rounded-full px-5 py-2 font-semibold ${isActive ? 'bg-white/20' : 'hover:bg-white/10'}`}
            >
              {t('nav.dashboard')}
            </NavLink>
          </nav>
          {me && (
            <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3">
              <span className="font-semibold">
                <span className="sr-only">{t('dashboard.wallet')} </span>
                <ChangingMoney cents={me.walletCents} />
              </span>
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
                <Button className="w-full" onClick={() => void signOut()}>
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
    </div>
  )
}
