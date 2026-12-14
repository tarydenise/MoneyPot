import { useEffect, useRef, useState } from 'react'

const SHOW_OLD_MS = 5_000

/** A value that shows old → new together, with a brief highlight, when it changes. */
export default function ChangingText({ value }: { value: string }) {
  const latest = useRef(value)
  const [from, setFrom] = useState<string | null>(null)

  useEffect(() => {
    if (latest.current === value) return
    setFrom(latest.current)
    latest.current = value
    const timer = setTimeout(() => setFrom(null), SHOW_OLD_MS)
    return () => clearTimeout(timer)
  }, [value])

  if (from === null) return value
  return (
    <span className="animate-changed rounded-lg">
      <span className="opacity-70">{from} → </span>
      {value}
    </span>
  )
}
