import { useAuthActions } from '@convex-dev/auth/react'
import { useQuery } from 'convex/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import DemoMenu from '../components/DemoMenu'
import { formatDateTime, formatMoney } from '../lib/format'

// MoneyPot time for display only: the device clock plus the demo offset.
function useMoneyPotTime(offsetMs: number | undefined) {
  const [deviceNow, setDeviceNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setDeviceNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return offsetMs === undefined ? undefined : deviceNow + offsetMs
}

/** A basic logged-in page for build item 1. The full dashboard comes later. */
export default function Dashboard() {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useQuery(api.users.me)
  const moneyPotNow = useMoneyPotTime(me?.clock.offsetMs)

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between gap-3 bg-teal-dark px-4 py-3 text-white">
        <span className="text-xl font-bold">{t('app.name')}</span>
        <div className="flex items-center gap-3">
          {me && <span className="font-semibold">{formatMoney(me.walletCents)}</span>}
          <button
            onClick={() => void signOut()}
            className="rounded-full border-2 border-outline px-4 py-1 font-semibold text-white hover:bg-white/10"
          >
            {t('auth.logOut')}
          </button>
        </div>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col gap-5 p-4">
        {me === undefined && <p>{t('app.loading')}</p>}
        {me && (
          <>
            <h1 className="text-2xl font-bold break-words">{t('dashboard.greeting', { name: me.name })}</h1>

            <section className="rounded-2xl border-2 border-outline bg-white p-5">
              <h2 className="font-semibold">{t('dashboard.wallet')}</h2>
              <p className="mt-1 text-3xl font-bold">{formatMoney(me.walletCents)}</p>
            </section>

            <section className="rounded-2xl border-2 border-outline bg-white p-5">
              <h2 className="font-semibold">{t('dashboard.myGroups')}</h2>
              {me.groups.length === 0 ? (
                <p className="mt-2">{t('dashboard.noGroups')}</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {me.groups.map((group) => (
                    <li key={group.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="break-words">{group.name}</span>
                      <span className="rounded-full bg-aqua px-3 py-0.5 text-sm">{t(`groupStatus.${group.status}`)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-2xl border-2 border-outline bg-white p-5">
              <h2 className="font-semibold">{t('dashboard.clock')}</h2>
              {moneyPotNow !== undefined && <p className="mt-1 text-lg">{formatDateTime(moneyPotNow, true)}</p>}
              {me.clock.tAt !== undefined && (
                <p className="mt-1 text-sm">{t('dashboard.nextT', { time: formatDateTime(me.clock.tAt) })}</p>
              )}
            </section>

            {me.isAdmin && <DemoMenu />}
          </>
        )}
      </main>
    </div>
  )
}
