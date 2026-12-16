import { useQuery } from 'convex/react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet, useLocation } from 'react-router'
import { api } from '../../convex/_generated/api'
import { ClockProvider } from '../lib/clock'
import { forgetTourStep } from '../lib/tour'
import Spotlight from './Spotlight'

/**
 * Around every logged-in screen, with or without the top bar (the
 * Announcement Room has none): the app's clock, the saved language, and the
 * payout announcement.
 */
export default function LoggedInShell() {
  const { i18n } = useTranslation()
  const me = useQuery(api.users.me)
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
      <Outlet />
      {me && <Spotlight />}
    </ClockProvider>
  )
}
