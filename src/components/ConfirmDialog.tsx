import { useEffect, useId, type ReactNode } from 'react'
import Button from './Button'

type Props = {
  title: string
  children: ReactNode
  confirmLabel: string
  dismissLabel: string
  onConfirm: () => void
  onDismiss: () => void
}

/** Asks before an action that can't be undone. Escape is the same as saying no. */
export default function ConfirmDialog({ title, children, confirmLabel, dismissLabel, onConfirm, onDismiss }: Props) {
  const titleId = useId()
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onDismiss])

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-teal-dark/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md rounded-2xl border-2 border-outline bg-white p-6"
      >
        <h3 id={titleId} className="text-lg font-bold">
          {title}
        </h3>
        <p className="mt-2">{children}</p>
        <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button onClick={onDismiss} autoFocus>
            {dismissLabel}
          </Button>
          <Button variant="main" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
