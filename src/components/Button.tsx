import type { ButtonHTMLAttributes } from 'react'

// Build spec section 6: the main action is gold with a dark teal outline;
// other actions have no fill and a light teal outline; small actions inside a
// card are dark with white text.
const VARIANTS = {
  main: 'border-2 border-teal-dark bg-gold text-teal-dark hover:brightness-95',
  other: 'border-2 border-outline bg-transparent text-teal-dark hover:bg-white/60',
  // A Frozen user can't use it.
  locked: 'inline-flex items-center justify-center gap-2 border-2 border-transparent bg-gray-200 text-slate-600 disabled:opacity-100',
  small: 'border-2 border-teal-dark bg-teal-dark text-white hover:brightness-125',
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS }

export default function Button({ variant = 'other', className = '', ...props }: Props) {
  return (
    <button
      {...props}
      className={`rounded-full px-5 py-2 font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
    />
  )
}
