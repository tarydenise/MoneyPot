import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { api } from '../../convex/_generated/api'
import { useNow } from '../lib/clock'
import Avatar from './Avatar'
import Button from './Button'
import { CrownIcon } from './Icons'

type Announcement = FunctionReturnType<typeof api.payouts.latest>[number]

// A member who opens MoneyPot up to 10 minutes after the payout deadline still sees it.
const FRESH_MS = 10 * 60_000
const SHOWN_MS = 9_000
const SEEN_KEY = 'moneypot.announcementsSeen'

function readSeen(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

/**
 * The payout announcement over any logged-in screen: the recipient's name, with
 * no amount. Each one shows once. Groups paid at the same time take turns,
 * starting with the group whose page is open.
 */
export default function Spotlight() {
  const announcements = useQuery(api.payouts.latest)
  const now = useNow()
  const { pathname } = useLocation()
  const [seen, setSeen] = useState(readSeen)

  if (announcements === undefined || now === null) return null
  const waiting = announcements.filter((a) => a.at <= now && now - a.at < FRESH_MS && !seen.includes(a.roundId))
  const next = waiting.find((a) => pathname.startsWith(`/groups/${a.groupId}`)) ?? waiting[0]
  if (next === undefined) return null

  function close() {
    const all = [...readSeen(), next.roundId]
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(all))
    setSeen(all)
  }
  return <Reveal key={next.roundId} announcement={next} onClose={close} />
}

const COINS = [
  { left: '8%', delay: 0, size: 2.5 },
  { left: '22%', delay: 0.9, size: 1.5 },
  { left: '36%', delay: 0.35, size: 2 },
  { left: '58%', delay: 1.2, size: 1.5 },
  { left: '72%', delay: 0.15, size: 2.75 },
  { left: '88%', delay: 0.7, size: 2 },
]

function Reveal({ announcement: { name, round, groupName }, onClose }: { announcement: Announcement; onClose: () => void }) {
  const { t } = useTranslation()
  // Focus goes back to what the member was doing.
  const [before] = useState(() => document.activeElement)
  useEffect(() => {
    const timer = setTimeout(onClose, SHOWN_MS)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('keydown', onKey)
      if (before instanceof HTMLElement) before.focus()
    }
    // Once per announcement: Spotlight re-renders every second.
  }, [])

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center overflow-hidden bg-teal-deep/90 p-4" onClick={onClose}>
      <div aria-hidden="true" className="spotlight-rays absolute" />
      {COINS.map(({ left, delay, size }) => (
        <span
          key={left}
          aria-hidden="true"
          className="spotlight-coin gold-metal absolute -top-12 rounded-full border-2 border-[#b9861f]"
          style={{ left, width: `${size}rem`, height: `${size}rem`, '--delay': `${delay}s` } as CSSProperties}
        />
      ))}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="spotlight-name"
        onClick={(event) => event.stopPropagation()}
        className="gold-metal animate-reveal relative w-full max-w-md rounded-3xl p-1.5 shadow-2xl shadow-gold/40"
      >
        <div className="panel-teal flex flex-col items-center rounded-[1.1rem] px-6 py-8 text-center text-white">
          <CrownIcon className="h-12" />
          <span className="gold-metal -mt-1 rounded-full p-1.5">
            <Avatar name={name} className="size-28 text-4xl" />
          </span>
          <p className="mt-5 text-sm font-semibold tracking-widest text-gold uppercase">{t('payout.recipient', { round })}</p>
          <p id="spotlight-name" className="gold-text max-w-full font-display text-5xl leading-tight font-bold break-words">
            {name}
          </p>
          <p className="mt-2 max-w-full break-words text-white/85">{groupName}</p>
          <Button autoFocus onClick={onClose} className="mt-6 text-white hover:bg-white/10">
            {t('payout.close')}
          </Button>
        </div>
      </div>
    </div>
  )
}
