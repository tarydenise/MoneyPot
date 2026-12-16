import { useEffect, useRef, useState } from 'react'

/** A status with a brief highlight when it changes. Amounts and counts don't use this. */
export default function Changing({ value, className = '' }: { value: string; className?: string }) {
  const latest = useRef(value)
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
