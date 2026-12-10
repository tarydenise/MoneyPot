import { useAuthActions } from '@convex-dev/auth/react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import Button from '../components/Button'
import CenteredCard from '../components/CenteredCard'
import Field from '../components/Field'

export default function LogIn() {
  const { t } = useTranslation()
  const { signIn } = useAuthActions()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setFailed(false)
    setBusy(true)
    try {
      await signIn('password', { flow: 'signIn', email, password })
      navigate('/dashboard', { replace: true })
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <CenteredCard>
      <h1 className="text-2xl font-bold">{t('auth.logInTitle')}</h1>
      <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
        <Field id="email" type="email" label={t('auth.email')} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        <Field
          id="password"
          type="password"
          label={t('auth.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
        {failed && (
          <p role="alert" className="text-error">
            {t('errors.logInFailed')}
          </p>
        )}
        <Button type="submit" variant="main" disabled={busy}>
          {busy ? t('auth.loggingIn') : t('auth.logInButton')}
        </Button>
      </form>
      <p className="mt-6 text-center">
        {t('auth.noAccount')}{' '}
        <Link to="/signup" className="font-semibold underline">
          {t('auth.signUpButton')}
        </Link>
      </p>
    </CenteredCard>
  )
}
