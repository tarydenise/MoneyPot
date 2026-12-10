import { useConvexAuth } from 'convex/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'

/** Logged-in screens only; anyone else goes to the login page. */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth()
  const { t } = useTranslation()
  if (isLoading) return <p className="p-6">{t('app.loading')}</p>
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return children
}
