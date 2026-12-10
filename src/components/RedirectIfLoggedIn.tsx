import { useConvexAuth } from 'convex/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'

/** Home, sign-up and login: a logged-in visit goes to the dashboard. */
export default function RedirectIfLoggedIn({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth()
  const { t } = useTranslation()
  if (isLoading) return <p className="p-6">{t('app.loading')}</p>
  if (isAuthenticated) return <Navigate to="/dashboard" replace />
  return children
}
