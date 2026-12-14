import type { ReactNode } from 'react'

export default function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`min-w-0 rounded-3xl border-2 border-outline bg-white p-5 ${className}`}>{children}</section>
}
