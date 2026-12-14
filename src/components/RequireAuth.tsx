import { useAuthActions } from '@convex-dev/auth/react'
import { useConvexAuth, useQuery } from 'convex/react'
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { api } from '../../convex/_generated/api'

/**
 * Logged-in screens only; anyone else goes to the login page. A browser still
 * logged in to a deleted account (Reset Demo deletes them) is signed out,
 * which also sends it to the login page.
 */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth()
  const { signOut } = useAuthActions()
  const { t } = useTranslation()
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip')
  const accountGone = isAuthenticated && me === null

  useEffect(() => {
    if (accountGone) void signOut()
  }, [accountGone, signOut])

  if (!isLoading && !isAuthenticated) return <Navigate to="/login" replace />
  if (isLoading || !me) return <p className="p-6">{t('app.loading')}</p>
  return children
}
