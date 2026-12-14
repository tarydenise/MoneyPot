import { useMutation } from 'convex/react'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../../convex/_generated/api'

// MoneyPot time on screen. It comes from the server once, then counts on with
// performance.now(), so a device set to the wrong time doesn't matter.

const RETRY_MS = 5_000

// MoneyPot time when performance.now() was 0, or null until the server answers.
const ClockContext = createContext<number | null>(null)

/** offsetMs is the demo clock's. When it changes, the time is read again. */
export function ClockProvider({ offsetMs, children }: { offsetMs: number | undefined; children: ReactNode }) {
  const readNow = useMutation(api.clock.now)
  const [base, setBase] = useState<number | null>(null)
  const latest = useRef(0)

  useEffect(() => {
    if (offsetMs === undefined) return
    let retry: ReturnType<typeof setTimeout> | undefined
    async function sync() {
      clearTimeout(retry)
      const call = ++latest.current
      const asked = performance.now()
      try {
        const now = await readNow()
        // Halfway through the trip is the best guess of when the server answered.
        if (call === latest.current) setBase(now - (asked + performance.now()) / 2)
      } catch (error) {
        console.error('Reading MoneyPot time failed.', error)
        if (call === latest.current) retry = setTimeout(() => void sync(), RETRY_MS)
      }
    }
    // performance.now() can stop while a phone sleeps.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync()
    }
    void sync()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      latest.current++
      clearTimeout(retry)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [offsetMs, readNow])

  return <ClockContext value={base}>{children}</ClockContext>
}

/** MoneyPot time, updated on each whole second. Null until the server answers. */
export function useNow(): number | null {
  const base = useContext(ClockContext)
  const [, tick] = useState(0)
  useEffect(() => {
    if (base === null) return
    let timer: ReturnType<typeof setTimeout>
    function wait() {
      timer = setTimeout(() => {
        tick((n) => n + 1)
        wait()
      }, 1_000 - ((base! + performance.now()) % 1_000))
    }
    wait()
    return () => clearTimeout(timer)
  }, [base])
  return base === null ? null : base + performance.now()
}
