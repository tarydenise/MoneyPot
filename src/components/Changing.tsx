import { useEffect, useRef, useState } from 'react'

/**
 * A value with a brief highlight when it changes. `from` is the value before a
 * change made just before this page opened, so that one is highlighted too.
 */
export default function Changing({ value, from, className = '' }: { value: string; from?: string; className?: string }) {
  const latest = useRef(from ?? value)
  const [changes, setChanges] = useState(0)

  useEffect(() => {
    if (latest.current === value) return
    latest.current = value
    setChanges((n) => n + 1)
  }, [value])

  // The key starts the highlight again on every change.
  return (
    <span key={changes} className={`rounded-lg ${changes > 0 ? 'animate-changed' : ''} ${className}`}>
      {value}
    </span>
  )
}
