import { useConvex, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { BURSTS, CHAT_MAX } from '../../convex/lib/roomRules'
import Avatar from '../components/Avatar'
import { CrownIcon } from '../components/Icons'
import LanguageMenu from '../components/LanguageMenu'
import { useNow } from '../lib/clock'
import { errorKey } from '../lib/errors'
import { formatCountdown } from '../lib/format'

type Room = NonNullable<FunctionReturnType<typeof api.rooms.room>>
type Message = NonNullable<FunctionReturnType<typeof api.rooms.messages>>[number]
type Person = NonNullable<FunctionReturnType<typeof api.rooms.joined>>[number]

// How often the screen tells the server the member is still here.
const HEARTBEAT_MS = 10_000

/**
 * SR6 (Announcement Room), Figure 15: full screen, with Leave, the joined
 * list and the globe, and no logo, help, bell or profile picture. Without
 * video, joined members show as picture bubbles. The spotlight over it comes
 * from LoggedInShell, like on every other screen. When the room closes, or
 * isn't open to this user, the screen goes back to the group page.
 */
export default function AnnouncementRoom() {
  const { t } = useTranslation()
  const { groupId = '' } = useParams()
  const navigate = useNavigate()
  const room = useQuery(api.rooms.room, { groupId })
  const messages = useQuery(api.rooms.messages, { groupId })
  const joined = useQuery(api.rooms.joined, { groupId })
  useRoomPresence(groupId as Id<'groups'>, room != null)

  const groupPage = `/groups/${groupId}`
  useEffect(() => {
    if (room === null) void navigate(groupPage, { replace: true })
  }, [room, navigate, groupPage])

  if (!room) return <div className="panel-teal min-h-dvh p-6 text-white">{t('app.loading')}</div>
  const people = joined ?? []

  return (
    <div className="panel-teal flex h-dvh flex-col overflow-hidden text-white">
      <h1 className="sr-only">
        {t('room.title')} · {room.groupName}
      </h1>
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-3 px-4 py-4 lg:max-w-none lg:gap-5 lg:px-10 lg:pb-6">
        <header className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void navigate(groupPage)}
            className="flex items-center gap-1 rounded-full bg-white/10 px-4 py-2 font-semibold hover:bg-white/20"
          >
            <span aria-hidden="true">‹</span> {t('room.leave')}
          </button>
          <p className="ml-auto flex items-center gap-2 rounded-full bg-white/10 py-1 pr-3 pl-1">
            <span aria-hidden="true" className="flex -space-x-2">
              {people.slice(0, 3).map((person) => (
                <Avatar key={person.id} name={person.name} className="size-8 text-xs ring-2 ring-teal-dark" />
              ))}
            </span>
            <span aria-hidden="true" className="font-semibold">
              {people.length}
            </span>
            <span className="sr-only">{t('room.joinedCount', { count: people.length })}</span>
          </p>
          <LanguageMenu saveToAccount />
        </header>

        {/* Phone: the tiles in a row, then the chat filling the rest. Desktop:
            the countdown at the top centre, large tiles filling the main area,
            and the chat as a rolling feed along the bottom. */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:gap-5">
          <section className="flex flex-col items-center gap-3 lg:min-h-0 lg:flex-1 lg:gap-5">
            <Countdown room={room} />
            <Bubbles people={people} recipientId={room.recipient?.id ?? null} />
          </section>
          <Chat groupId={groupId as Id<'groups'>} room={room} messages={messages ?? undefined} />
        </div>
      </div>
    </div>
  )
}

/** "Payout in mm:ss" from the server's time, reaching 00:00 at the payout deadline; then the recipient until the room closes. */
function Countdown({ room }: { room: Room }) {
  const { t } = useTranslation()
  const now = useNow()
  if (room.recipient !== null) {
    return (
      <p role="status" className="gold-metal animate-reveal max-w-full rounded-full px-6 py-2 text-center text-lg font-semibold break-words text-teal-dark shadow-lg shadow-gold/30 lg:px-10 lg:py-3 lg:text-2xl">
        <Trans
          i18nKey="room.received"
          values={{ name: room.recipient.name }}
          components={{ gold: <strong className="font-display text-2xl lg:text-4xl" /> }}
          shouldUnescape={false}
        />
      </p>
    )
  }
  const left = now === null ? null : Math.max(room.dueAt - now, 0)
  return (
    <div className="flex flex-col items-center gap-1">
      <p role="timer" className="flex items-center gap-3 rounded-full border-2 border-gold/70 px-6 py-2 lg:gap-5 lg:px-10 lg:py-3">
        <span className="text-sm font-semibold tracking-widest text-gold uppercase lg:text-base">{t('room.payoutIn')}</span>
        <span className="font-display text-3xl font-bold text-gold tabular-nums lg:text-5xl">{left === null ? '--:--' : formatCountdown(left)}</span>
      </p>
      {left === 0 && (
        <p role="status" className="animate-pulse font-semibold">
          {t('payout.announcing')}
        </p>
      )}
    </div>
  )
}

/**
 * Where the video tiles would be: a picture bubble for each joined member. The
 * recipient's gets the crown. On a desktop the tiles share one row, as large as
 * the main area allows, at 3:4, so video tiles can take their place later.
 */
function Bubbles({ people, recipientId }: { people: Person[]; recipientId: Id<'users'> | null }) {
  const { t } = useTranslation()
  if (people.length === 0) return <p className="py-8 text-white/70">{t('room.waiting')}</p>
  return (
    // On a phone the wrapper adds nothing. On a desktop it's the size the tiles fit into.
    <div className="contents lg:block lg:min-h-0 lg:w-full lg:flex-1 lg:[container-type:size]">
    <ul className="flex max-w-full gap-2 overflow-x-auto px-1 pt-6 pb-1 lg:h-full lg:max-w-none lg:items-center lg:justify-center lg:gap-6 lg:overflow-visible lg:p-0 lg:pt-10">
      {people.map(({ id, name, isMe }) => {
        const crowned = id === recipientId
        return (
          <li
            key={id}
            style={{ '--tiles': people.length } as CSSProperties}
            className={`relative flex aspect-[3/4] w-28 shrink-0 flex-col items-center justify-center rounded-2xl border-2 bg-white/5 sm:w-36 lg:room-tile lg:rounded-3xl ${
              crowned ? 'border-gold shadow-lg shadow-gold/30' : 'border-white/15'
            }`}
          >
            {crowned && <CrownIcon className="absolute -top-5 h-8 lg:-top-9 lg:h-14" />}
            <Avatar name={name} className="size-16 text-2xl ring-2 ring-outline sm:size-20 sm:text-3xl lg:size-32 lg:text-5xl" />
            <span className="absolute right-2 bottom-2 left-2 truncate text-sm font-semibold lg:right-4 lg:bottom-3 lg:left-4 lg:text-lg">{isMe ? t('room.you', { name }) : name}</span>
          </li>
        )
      })}
    </ul>
    </div>
  )
}

type Floating = { id: string; emoji: string; left: number }

/** The chat, the recipient line at the reveal, emoji bursts floating up, the message box and the five burst buttons. */
function Chat({ groupId, room, messages }: { groupId: Id<'groups'>; room: Room; messages: Message[] | undefined }) {
  const { t } = useTranslation()
  const send = useMutation(api.rooms.send)
  const burst = useMutation(api.rooms.burst)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const feed = useRef<HTMLOListElement>(null)

  type Line = { id: string; at: number; name: string; kind: 'chat' | 'joined' | 'recipient'; text: string }
  const lines: Line[] = (messages ?? [])
    .filter((m): m is Message & { kind: 'chat' | 'joined' } => m.kind !== 'emoji')
    .map((m) => ({ id: m.id, at: m.at, name: m.name, kind: m.kind, text: m.text }))
  if (room.recipient !== null) {
    lines.push({ id: 'recipient', at: room.dueAt, name: room.recipient.name, kind: 'recipient', text: '' })
    lines.sort((a, b) => a.at - b.at)
  }

  // The newest line stays in view, also when the feed changes size (a phone
  // turned sideways, a window resized).
  useEffect(() => {
    const el = feed.current
    if (el === null) return
    const pin = () => el.scrollTo({ top: el.scrollHeight })
    pin()
    const observer = new ResizeObserver(pin)
    observer.observe(el)
    return () => observer.disconnect()
  }, [lines.length])

  // Only bursts that arrive after the screen has loaded float up, once each.
  // Bursts already in the room when it loads (for example after a reload) never
  // replay: the first loaded list only marks them as seen. The list is
  // undefined until it has loaded, so an empty placeholder can't count as it.
  const [floating, setFloating] = useState<Floating[]>([])
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (messages === undefined) return
    const bursts = messages.filter((m) => m.kind === 'emoji')
    if (seen.current === null) {
      seen.current = new Set(bursts.map((b) => b.id))
      return
    }
    const fresh = bursts.filter((b) => !seen.current!.has(b.id))
    if (fresh.length === 0) return
    for (const b of fresh) seen.current.add(b.id)
    setFloating((now) => [...now, ...fresh.map((b) => ({ id: b.id, emoji: b.text, left: 10 + Math.random() * 60 }))])
  }, [messages])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const typed = text
    if (typed.trim() === '') return
    setText('')
    setError(null)
    try {
      await send({ groupId, text: typed })
    } catch (err) {
      setText(typed)
      setError(errorKey(err))
    }
  }

  async function onBurst(emoji: string) {
    setError(null)
    try {
      await burst({ groupId, emoji })
    } catch (err) {
      setError(errorKey(err))
    }
  }

  return (
    <section className="relative flex min-h-0 flex-1 flex-col gap-3 lg:flex-none">
      <ol
        ref={feed}
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-14 lg:room-feed-fade lg:h-44 lg:flex-none lg:pr-32 lg:[scrollbar-width:none] lg:text-lg lg:[&>li:first-child]:mt-auto"
      >
        {lines.map((line) => (
          <li key={line.id} className="flex items-start gap-2">
            <Avatar name={line.name} className="mt-0.5 size-7 text-[0.65rem]" />
            <p className="min-w-0 break-words">
              <span className={`font-semibold ${line.kind === 'chat' ? 'text-gold' : 'text-aqua/80'}`}>{line.name}</span>{' '}
              <span className={line.kind === 'chat' ? '' : 'text-white/70'}>
                {line.kind === 'chat' ? line.text : line.kind === 'joined' ? t('room.joined') : t('room.recipientLine', { round: room.round })}
              </span>
            </p>
          </li>
        ))}
      </ol>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 bottom-24 w-16 overflow-hidden lg:fixed lg:top-auto lg:right-10 lg:bottom-44 lg:h-[50vh] lg:w-28"
      >
        {floating.map(({ id, emoji, left }) => (
          <span
            key={id}
            className="animate-burst absolute bottom-0 text-4xl lg:text-5xl"
            style={{ left: `${left}%` } as CSSProperties}
            onAnimationEnd={() => setFloating((now) => now.filter((f) => f.id !== id))}
          >
            {emoji}
          </span>
        ))}
      </div>
      {/* On a desktop the message box and the bursts share one row. */}
      <div className="contents lg:flex lg:flex-wrap lg:items-center lg:gap-x-4 lg:gap-y-2">
      <form onSubmit={(event) => void onSubmit(event)} className="flex gap-2 lg:min-w-0 lg:flex-1">
        <label htmlFor="room-message" className="sr-only">
          {t('room.messageLabel')}
        </label>
        <input
          id="room-message"
          value={text}
          maxLength={CHAT_MAX}
          enterKeyHint="send"
          autoComplete="off"
          placeholder={t('room.messagePlaceholder')}
          onChange={(event) => setText(event.target.value)}
          className="min-w-0 flex-1 rounded-full bg-white/10 px-5 py-3 text-base text-white placeholder:text-white/60 focus:outline-2 focus:outline-gold lg:py-4 lg:text-lg"
        />
        <button
          type="submit"
          disabled={text.trim() === ''}
          className="rounded-full border-2 border-teal-dark bg-gold px-5 font-semibold text-teal-dark hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('room.send')}
        </button>
      </form>
      {error !== null && (
        <p role="alert" className="-mt-1 text-sm font-semibold text-[#ffb4b4] lg:order-last lg:mt-0 lg:basis-full">
          {t(error)}
        </p>
      )}
      <div role="group" aria-label={t('room.burstsLabel')} className="grid grid-cols-5 gap-2 lg:w-96 lg:shrink-0">
        {BURSTS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={t('room.burst', { emoji })}
            onClick={() => void onBurst(emoji)}
            className="rounded-2xl bg-white/10 py-2 text-2xl transition hover:bg-white/20 active:scale-95"
          >
            {emoji}
          </button>
        ))}
      </div>
      </div>
    </section>
  )
}

/**
 * Keeps this member on the joined list while the room is on screen: a
 * heartbeat every 10 seconds. Leaving, closing the tab or hiding the page
 * takes them off; showing it again puts them back.
 */
function useRoomPresence(groupId: Id<'groups'>, active: boolean) {
  const convex = useConvex()
  const heartbeat = useMutation(api.rooms.heartbeat)
  const disconnect = useMutation(api.rooms.disconnect)

  useEffect(() => {
    if (!active) return
    const sessionId = crypto.randomUUID()
    let token: string | null = null
    let stopped = false
    let timer: ReturnType<typeof setInterval> | undefined

    const leave = () => {
      if (token !== null) void disconnect({ sessionToken: token })
      token = null
    }
    const beat = async () => {
      try {
        const next = await heartbeat({ groupId, sessionId, interval: HEARTBEAT_MS })
        if (stopped || document.hidden) void disconnect({ sessionToken: next })
        else token = next
      } catch {
        // The room has closed: the screen goes back to the group page.
      }
    }
    const start = () => {
      clearInterval(timer)
      void beat()
      timer = setInterval(() => void beat(), HEARTBEAT_MS)
    }
    const onVisibility = () => {
      if (!document.hidden) return start()
      clearInterval(timer)
      leave()
    }
    // A closing page can't wait for a reply, so it sends the disconnect as a beacon.
    const onUnload = () => {
      if (token === null) return
      const body = JSON.stringify({ path: 'rooms:disconnect', args: { sessionToken: token } })
      navigator.sendBeacon(`${convex.url}/api/mutation`, new Blob([body], { type: 'application/json' }))
    }

    start()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onUnload)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onUnload)
      leave()
    }
  }, [active, groupId, heartbeat, disconnect, convex])
}
