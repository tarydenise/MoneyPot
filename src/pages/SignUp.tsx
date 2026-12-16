import { useAuthActions } from '@convex-dev/auth/react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import Button from '../components/Button'
import CenteredCard from '../components/CenteredCard'
import Field from '../components/Field'
import { errorKey } from '../lib/errors'

const NAME_MAX = 50
const PASSWORD_MIN = 8

export default function SignUp() {
  const { t, i18n } = useTranslation()
  const { signIn } = useAuthActions()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (name.trim().length === 0 || name.trim().length > NAME_MAX) return setError('errors.nameInvalid')
    if (password.length < PASSWORD_MIN) return setError('errors.passwordShort')
    setError(null)
    setBusy(true)
    try {
      // SR4 (Language Options): the language on screen is saved to the new account.
      await signIn('password', { flow: 'signUp', name: name.trim(), email, password, language: i18n.resolvedLanguage ?? 'en' })
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setError(errorKey(err, 'errors.signUpFailed'))
      setBusy(false)
    }
  }

  return (
    <CenteredCard>
      <h1 className="text-2xl font-bold">{t('auth.signUpTitle')}</h1>
      <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
        <Field id="name" label={t('auth.name')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={NAME_MAX} required />
        <Field id="email" type="email" label={t('auth.email')} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        <Field
          id="password"
          type="password"
          label={t('auth.password')}
          hint={t('auth.passwordHint')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
        />
        {error !== null && (
          <p role="alert" className="text-error">
            {t(error)}
          </p>
        )}
        <Button type="submit" variant="main" disabled={busy}>
          {busy ? t('auth.signingUp') : t('auth.signUpButton')}
        </Button>
      </form>
      <p className="mt-6 text-center">
        {t('auth.haveAccount')}{' '}
        <Link to="/login" className="font-semibold underline">
          {t('auth.logInButton')}
        </Link>
      </p>
    </CenteredCard>
  )
}
