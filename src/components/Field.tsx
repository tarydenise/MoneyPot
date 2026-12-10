import type { InputHTMLAttributes } from 'react'

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }

export default function Field({ label, hint, id, ...props }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        {...props}
        className="w-full rounded-lg border-2 border-outline bg-white px-3 py-2 text-teal-dark focus:border-teal-dark focus:outline-none"
      />
      {hint !== undefined && <p className="text-sm text-teal-dark/70">{hint}</p>}
    </div>
  )
}
