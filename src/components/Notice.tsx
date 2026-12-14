import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'

const SHOWN_MS = 8_000

/**
 * The short confirmation after an action that moved to another page, sent as
 * navigate(page, { state: { notice: 'translation.key' } }). It clears itself,
 * so it isn't left on screen once the page changes.
 */
export default function Notice() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { key, pathname, state } = useLocation()
  const notice = (state as { notice?: string } | null)?.notice

  useEffect(() => {
    if (notice === undefined) return
    const timer = setTimeout(() => {
      // A newer confirmation may have just replaced this one. Leave it alone.
      if ((window.history.state as { key?: string } | null)?.key !== key) return
      void navigate(pathname, { replace: true, state: null })
    }, SHOWN_MS)
    return () => clearTimeout(timer)
  }, [notice, key, pathname, navigate])

  if (notice === undefined) return null
  return (
    <p role="status" className="rounded-2xl border-2 border-outline bg-white px-5 py-3 font-semibold">
      {t(notice)}
    </p>
  )
}
