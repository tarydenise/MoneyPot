import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import CenteredCard from '../components/CenteredCard'

export default function Home() {
  const { t } = useTranslation()
  return (
    <CenteredCard>
      <h1 className="text-center text-3xl font-bold">{t('app.name')}</h1>
      <p className="mt-3 text-center">{t('app.tagline')}</p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
        <Link
          to="/signup"
          className="rounded-full border-2 border-teal-dark bg-gold px-5 py-2 text-center font-semibold hover:brightness-95"
        >
          {t('home.signUp')}
        </Link>
        <Link
          to="/login"
          className="rounded-full border-2 border-outline px-5 py-2 text-center font-semibold hover:bg-aqua"
        >
          {t('home.logIn')}
        </Link>
      </div>
    </CenteredCard>
  )
}
