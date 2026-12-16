import type { FunctionReturnType } from 'convex/server'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { api } from '../../convex/_generated/api'
import { useNow } from '../lib/clock'
import { formatCountdown, formatMoney } from '../lib/format'
import Avatar from './Avatar'
import { SparkleIcon } from './Icons'
import NameIn from './NameIn'

type GroupPage = NonNullable<FunctionReturnType<typeof api.groups.page>>

const COUNTDOWN_MS = 10 * 60_000

/**
 * The payout on the group page: a live countdown in the last 10 minutes, which
 * becomes the announcement. The latest recipient then stays until the next
 * countdown. Only the recipient sees an amount, from their own money entry.
 * SR6: Join Announcement Room shows only while the room is open, from 10
 * minutes before the payout deadline to 10 minutes after.
 */
export default function PayoutBanner({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const now = useNow()
  const { nextPayout, lastPayout, myPot } = group
  const left = nextPayout === null || now === null ? null : nextPayout.dueAt - now
  const join = group.room?.open === true && (
    <Link
      to={`/groups/${group.id}/room`}
      className="mt-4 inline-flex rounded-full border-2 border-teal-dark bg-gold px-5 py-2 font-semibold text-teal-dark hover:brightness-95"
    >
      {t('room.join')}
    </Link>
  )

  if (left !== null && left <= COUNTDOWN_MS) {
    return (
      <Frame>
        <div className="flex flex-col items-center gap-1 py-2 text-center">
          <p className="text-sm font-semibold tracking-widest text-gold uppercase">
            {t('payout.roundPayout', { round: nextPayout!.round })}
          </p>
          {left > 0 ? (
            <p className="font-display text-5xl font-bold tabular-nums" role="timer">
              {formatCountdown(left)}
            </p>
          ) : (
            <p className="animate-pulse font-display text-3xl font-bold" role="status">
              {t('payout.announcing')}
            </p>
          )}
          {join}
        </div>
      </Frame>
    )
  }
  if (lastPayout === null) return null
  return (
    <Frame>
      <div key={lastPayout.roundId} role="status" className="animate-reveal flex flex-wrap items-center gap-x-6 gap-y-4">
        <span className="gold-metal shrink-0 rounded-full p-1">
          <Avatar name={lastPayout.name} className="size-16 text-2xl sm:size-20" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-sm font-semibold tracking-widest text-gold uppercase">
            {t('payout.recipient', { round: lastPayout.round })}
          </p>
          <p className="font-display text-2xl font-bold break-words sm:text-3xl">
            <NameIn text="payout.received" name={lastPayout.name} />
          </p>
          {myPot !== null && (
            <p className="mt-2 flex flex-wrap gap-2 font-semibold">
              <span className="rounded-full border border-gold/60 px-3 py-0.5 text-gold">
                ↑ {t('payout.toWallet', { amount: formatMoney(myPot.potCents) })}
              </span>
              {myPot.debtsRepaidCents > 0 && (
                <span className="rounded-full border border-outline/60 px-3 py-0.5">
                  {t('payout.debtsRepaid', { amount: formatMoney(myPot.debtsRepaidCents) })}
                </span>
              )}
            </p>
          )}
          {join}
        </div>
      </div>
    </Frame>
  )
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <section className="gold-metal rounded-3xl p-1.5 shadow-lg shadow-gold/30">
      <div className="panel-teal relative overflow-hidden rounded-[1.1rem] p-5 text-white sm:px-8">
        <SparkleIcon className="absolute top-4 right-1/3 hidden size-7 text-gold/90 sm:block" />
        <SparkleIcon className="absolute right-1/5 bottom-5 hidden size-4 text-gold/70 sm:block" />
        <div className="relative">{children}</div>
      </div>
    </section>
  )
}
