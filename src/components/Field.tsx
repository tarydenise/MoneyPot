import type { InputHTMLAttributes } from 'react'
import { AlertIcon } from './Icons'

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string; prefix?: string }

export default function Field({ label, hint, error, prefix, id, ...props }: Props) {
  const note = error ?? hint
  const noteId = `${id}-note`
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <div
        className={`flex items-center rounded-lg border-2 ${
          error === undefined ? 'border-outline bg-white focus-within:border-teal-dark' : 'border-error bg-error-soft'
        }`}
      >
        {prefix !== undefined && <span className="pl-3 font-semibold text-muted">{prefix}</span>}
        <input
          id={id}
          aria-invalid={error !== undefined}
          aria-describedby={note === undefined ? undefined : noteId}
          {...props}
          className="w-full min-w-0 bg-transparent px-3 py-2 text-teal-dark outline-none"
        />
      </div>
      {note !== undefined && (
        <p
          id={noteId}
          role={error === undefined ? undefined : 'alert'}
          className={`flex items-center gap-1.5 text-sm ${error === undefined ? 'text-muted' : 'font-semibold text-error'}`}
        >
          {error !== undefined && <AlertIcon className="size-4 shrink-0" />}
          {note}
        </p>
      )}
    </div>
  )
}
