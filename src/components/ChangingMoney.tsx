import { useEffect, useRef, useState } from 'react'
import { formatMoney } from '../lib/format'

const COUNT_MS = 900
const SHOW_OLD_MS = 5_000

/**
 * An amount that shows its own changes: the old and new values together, a
 * count from one to the other, and a brief highlight. `from` is the old value of
 * a change made just before this page opened.
 */
export default function ChangingMoney({ cents, from, className = '' }: { cents: number; from?: number; className?: string }) {
  const latest = useRef(from ?? cents)
  const [change, setChange] = useState<{ from: number; shown: number } | null>(null)

  useEffect(() => {
    const from = latest.current
    if (from === cents) return
    latest.current = cents
    const startedAt = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const progress = Math.min(Math.max((now - startedAt) / COUNT_MS, 0), 1)
      setChange({ from, shown: Math.round(from + (cents - from) * progress) })
      if (progress < 1) frame = requestAnimationFrame(step)
    })
    const timer = setTimeout(() => setChange(null), SHOW_OLD_MS)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [cents])

  if (change === null) return <span className={className}>{formatMoney(cents)}</span>
  return (
    <span className={`animate-changed rounded-lg ${className}`}>
      <span className="text-[0.8em] opacity-70">{formatMoney(change.from)} → </span>
      {formatMoney(change.shown)}
    </span>
  )
}
