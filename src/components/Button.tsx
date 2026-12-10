import type { ButtonHTMLAttributes } from 'react'

// Build spec section 6: the main action is gold with a dark teal outline;
// other actions have no fill and a light teal outline.
const VARIANTS = {
  main: 'border-2 border-teal-dark bg-gold text-teal-dark hover:brightness-95',
  other: 'border-2 border-outline bg-transparent text-teal-dark hover:bg-white/60',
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
