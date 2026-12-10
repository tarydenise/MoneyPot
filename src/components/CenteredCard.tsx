import type { ReactNode } from 'react'

/** The logged-out screens: one white card in the middle of the page. */
export default function CenteredCard({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border-2 border-outline bg-white p-6 sm:p-8">{children}</div>
    </main>
  )
}
