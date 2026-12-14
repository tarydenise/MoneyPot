import { useEffect, useId, useRef, useState } from 'react'

/**
 * The (i) icon to the left of a button, with its explanation. The tip opens to
 * the left, or above on a phone, where there's no room beside it.
 */
export default function InfoTip({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const tipId = useId()

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span
      ref={root}
      className="relative shrink-0"
      onPointerEnter={(event) => event.pointerType === 'mouse' && setOpen(true)}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-describedby={open ? tipId : undefined}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="flex size-7 items-center justify-center rounded-full border-2 border-muted text-sm font-bold text-muted"
      >
        i
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute bottom-full left-0 z-20 mb-2 w-64 rounded-2xl bg-teal-dark px-4 py-3 text-sm text-white shadow-lg lg:top-1/2 lg:right-full lg:bottom-auto lg:left-auto lg:mr-2 lg:mb-0 lg:-translate-y-1/2"
        >
          {text}
        </span>
      )}
    </span>
  )
}
