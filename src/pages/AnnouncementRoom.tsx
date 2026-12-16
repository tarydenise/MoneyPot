import { useAction, useConvex, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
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
import { initialsImage } from '../lib/initials'
import { importKit, keepKitInside, watchSoundPrompt } from '../lib/kitLayers'
import { markKit } from '../lib/kitTiles'

type Room = NonNullable<FunctionReturnType<typeof api.rooms.room>>
type Message = NonNullable<FunctionReturnType<typeof api.rooms.messages>>[number]
type Person = NonNullable<FunctionReturnType<typeof api.rooms.joined>>[number]

// How often the screen tells the server the member is still here.
const HEARTBEAT_MS = 10_000

/**
 * SR6 (Announcement Room), Figure 15: full screen, with Leave, the joined
 * list and the globe, and no logo, help, bell or profile picture. The video
 * tiles fill the space between the countdown and the chat; if video can't
 * start, joined members show as picture bubbles there instead. The spotlight
 * over it comes from LoggedInShell, like on every other screen. When the room
 * closes, or isn't open to this user, the screen goes back to the group page,
 * which ends the call.
 */
export default function AnnouncementRoom() {
  const { t } = useTranslation()
  const { groupId = '' } = useParams()
  const navigate = useNavigate()
  const room = useQuery(api.rooms.room, { groupId })
  const messages = useQuery(api.rooms.messages, { groupId })
  const joined = useQuery(api.rooms.joined, { groupId })
  useRoomPresence(groupId as Id<'groups'>, room != null)
  useWakeLock(room != null)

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

        {/* The video tiles fill the space between the countdown and the
            chat at every width. The chat is a short rolling feed along the
            bottom, with older lines fading toward the top. */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 lg:gap-5">
          <section className="flex min-h-0 flex-1 flex-col items-center gap-3 lg:gap-5">
            <Countdown room={room} />
            <Video
              groupId={groupId as Id<'groups'>}
              recipientId={room.recipient?.id ?? null}
              onLeave={() => void navigate(groupPage)}
              fallback={<Bubbles people={people} recipientId={room.recipient?.id ?? null} />}
            />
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

type VideoState = 'connecting' | 'live' | 'failed'

/**
 * The ZEGOCLOUD Video Conference Kit, with a room token from Convex (members
 * only, while the room is open). Members join at once, with mic and camera
 * off; the kit's own buttons turn them on. Camera-off members show as picture
 * bubbles. The kit's chat, member list, timer, screen sharing, room details
 * and leave screen are off: ours stay. Its hang-up button does what Leave
 * does. Leaving the screen (Leave, the room closing) ends the call. The tiles
 * are restyled to match the room (Figure 15), and the recipient's tile gets
 * the gold frame and the recipient tab from the reveal until the room closes.
 */
function Video({
  groupId,
  recipientId,
  onLeave,
  fallback,
}: {
  groupId: Id<'groups'>
  recipientId: Id<'users'> | null
  onLeave: () => void
  fallback: ReactNode
}) {
  const { t } = useTranslation()
  const roomToken = useAction(api.video.roomToken)
  const container = useRef<HTMLDivElement>(null)
  const layers = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<VideoState>('connecting')
  const [roomId, setRoomId] = useState<string | null>(null)
  // The kit's hidden "Resume" prompt, while sound is blocked (iPhone Safari).
  const [soundPrompt, setSoundPrompt] = useState<HTMLElement | null>(null)
  useEffect(() => watchSoundPrompt(setSoundPrompt), [])
  const leaveRef = useRef(onLeave)
  leaveRef.current = onLeave

  useEffect(() => {
    let ended = false
    let kit: { destroy(): void } | null = null
    let park: (() => void) | null = null
    void (async () => {
      try {
        const [{ ZegoUIKitPrebuilt }, access] = await Promise.all([importKit(), roomToken({ groupId })])
        if (ended || container.current === null || layers.current === null) return
        park = keepKitInside(layers.current)
        setRoomId(access.roomId)
        const kitToken = ZegoUIKitPrebuilt.generateKitTokenForProduction(access.appId, access.token, access.roomId, access.userId, access.userName)
        const zp = ZegoUIKitPrebuilt.create(kitToken)
        kit = zp
        zp.joinRoom({
          container: container.current,
          scenario: { mode: ZegoUIKitPrebuilt.VideoConference },
          layout: 'Grid',
          showPreJoinView: false,
          turnOnMicrophoneWhenJoining: false,
          turnOnCameraWhenJoining: false,
          useFrontFacingCamera: true,
          showNonVideoUser: true,
          showOnlyAudioUser: true,
          showTextChat: false,
          lowerLeftNotification: { showTextChat: false, showUserJoinAndLeave: false },
          showUserList: false,
          showRoomTimer: false,
          showScreenSharingButton: false,
          showRoomDetailsButton: false,
          showLayoutButton: false,
          showMoreButton: false,
          showAudioVideoSettingsButton: false,
          showPinButton: false,
          showLeavingView: false,
          showLeaveRoomConfirmDialog: false,
          // On a phone the kit's toolbar stays shown, at the bottom of the video area, instead of popping up on a tap.
          autoHideFooter: false,
          sharedLinks: [],
          onUserAvatarSetter: (users) => {
            for (const user of users) user.setUserAvatar?.(initialsImage(user.userName ?? ''))
          },
          onJoinRoom: () => {
            if (!ended) setState('live')
          },
          // The kit's hang-up button: the same as Leave.
          onLeaveRoom: () => {
            if (!ended) leaveRef.current()
          },
        })
      } catch (error) {
        console.error('The video could not start.', error)
        if (!ended) setState('failed')
      }
    })()
    return () => {
      ended = true
      kit?.destroy()
      park?.()
    }
  }, [groupId, roomToken])

  // Marks the kit's tiles whenever the kit changes them or the area changes
  // size, and places the recipient's crown on top of their tile. The crown is
  // ours, drawn above the kit, so the kit can't clip it.
  const wrapper = useRef<HTMLDivElement>(null)
  const [crown, setCrown] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const host = container.current
    const box = wrapper.current
    if (host === null || box === null || roomId === null) return
    let frame = 0
    const place = () => {
      const tile = markKit(host, { roomId, recipientId })
      if (tile === null) return setCrown(null)
      const t = tile.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      const next = { x: Math.round(t.left + t.width / 2 - b.left), y: Math.round(t.top - b.top) }
      setCrown((now) => (now !== null && now.x === next.x && now.y === next.y ? now : next))
    }
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(place)
    }
    update()
    const changes = new MutationObserver(update)
    changes.observe(host, { childList: true, subtree: true })
    const sizes = new ResizeObserver(update)
    sizes.observe(host)
    window.addEventListener('resize', update)
    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      sizes.disconnect()
      window.removeEventListener('resize', update)
      setCrown(null)
    }
  }, [roomId, recipientId])

  return (
    <div ref={wrapper} className="relative flex min-h-0 w-full flex-1 flex-col items-center">
      {state !== 'live' && (
        <div className="flex w-full flex-col items-center gap-2 lg:min-h-0 lg:flex-1">
          {fallback}
          <p role="status" className="text-sm text-white/70">
            {t(state === 'failed' ? 'room.videoFailed' : 'room.videoConnecting')}
          </p>
        </div>
      )}
      {/* Full size from the start, hidden until the call has joined.
          room-video keeps everything from the kit inside the video area: its
          fixed-position toolbar and pop-ups, and the layers it puts on the
          page body (moved into the layers box). isolation keeps them all below
          the spotlight. The space above it is room for the recipient's crown. */}
      <div className={`room-video absolute inset-x-0 top-5 bottom-0 isolate lg:top-9 overflow-hidden rounded-2xl lg:rounded-3xl ${state === 'live' ? '' : 'invisible'}`}>
        <div ref={container} className="absolute inset-0" />
        <div ref={layers} className="pointer-events-none absolute inset-0 z-10 [&>*]:pointer-events-auto" />
      </div>
      {state === 'live' && crown !== null && (
        <span
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-[62%]"
          style={{ left: crown.x, top: crown.y }}
        >
          <CrownIcon className="block h-8 lg:h-14" />
        </span>
      )}
      {state === 'live' && soundPrompt !== null && (
        // The tap itself unlocks sound: the kit's resume runs inside it.
        <button
          type="button"
          onClick={() => {
            soundPrompt.click()
            setSoundPrompt(null)
          }}
          className="absolute top-1/2 left-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border-2 border-teal-dark bg-gold px-5 py-2 font-semibold whitespace-nowrap text-teal-dark shadow-lg hover:brightness-95"
        >
          <span aria-hidden="true">🔊</span> {t('room.tapForSound')}
        </button>
      )}
    </div>
  )
}

/**
 * Before video starts, or if it can't: a picture bubble for each joined member. The
 * recipient's gets the crown. On a desktop the tiles share one row, as large as
 * the main area allows, at 3:4, so video tiles can take their place later.
 */
function Bubbles({ people, recipientId }: { people: Person[]; recipientId: Id<'users'> | null }) {
  const { t } = useTranslation()
  if (people.length === 0) return <p className="py-8 text-white/70">{t('room.waiting')}</p>
  return (
    // On a phone the wrapper adds nothing. On a desktop it's the size the tiles fit into.
    <div className="contents lg:block lg:min-h-0 lg:w-full lg:flex-1 lg:[container-type:size]">
    <ul className="no-scrollbar flex max-w-full gap-2 overflow-x-auto px-1 pt-6 pb-1 lg:h-full lg:max-w-none lg:items-center lg:justify-center lg:gap-6 lg:overflow-visible lg:p-0 lg:pt-10">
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
    <section className="relative mt-auto flex flex-none flex-col gap-3">
      <ol
        ref={feed}
        aria-live="polite"
        className="room-feed-fade no-scrollbar flex max-h-44 flex-none flex-col gap-2 overflow-y-auto pr-14 lg:pr-32 lg:text-lg [&>li:first-child]:mt-auto"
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
        className="pointer-events-none fixed right-2 bottom-40 h-[45vh] w-16 overflow-hidden lg:right-10 lg:bottom-44 lg:h-[50vh] lg:w-28"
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
 * Keeps the screen awake while the room is open (Screen Wake Lock, where the
 * browser has it: iPhone Safari 16.4 and later). The browser drops the lock
 * when the page is hidden, so it's asked for again when the page comes back.
 */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let stopped = false
    const request = async () => {
      if (document.hidden) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (stopped) void next.release()
        else lock = next
      } catch {
        // Not allowed right now (low battery mode, for example): the screen may lock.
      }
    }
    const onVisibility = () => void request()
    void request()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', onVisibility)
      void lock?.release()
    }
  }, [active])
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
