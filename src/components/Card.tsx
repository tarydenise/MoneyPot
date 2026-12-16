import type { ReactNode } from 'react'

type Props = { children: ReactNode; className?: string; /** An Onboarding Tour step points here. */ tour?: string }

export default function Card({ children, className = '', tour }: Props) {
  return (
    <section data-tour={tour} className={`min-w-0 rounded-3xl border-2 border-outline bg-white p-5 ${className}`}>
      {children}
    </section>
  )
}
