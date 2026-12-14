import { useEffect, useRef, type ReactNode } from 'react'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Read aloud for the button. */
  label: string
  button: ReactNode
  buttonClassName?: string
  children: ReactNode
}

/** A top-bar button with a panel under it. Escape or a click elsewhere closes it. */
export default function Popover({ open, onOpenChange, label, button, buttonClassName = '', children }: Props) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onOpenChange(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onOpenChange])

  return (
    <div ref={root} className="relative shrink-0">
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => onOpenChange(!open)} className={buttonClassName}>
        {button}
      </button>
      {open && (
        <div className="fixed inset-x-4 top-18 z-20 rounded-2xl border-2 border-outline bg-white p-4 text-teal-dark shadow-lg sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-80">
          {children}
        </div>
      )}
    </div>
  )
}
