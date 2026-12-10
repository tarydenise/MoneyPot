import { useTranslation } from 'react-i18next'

export default function PlaceholderPage() {
  const { t } = useTranslation()

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#E2F4F1] p-6">
      <div className="max-w-md rounded-2xl border-2 border-[#9CC3BD] bg-white p-8 text-center">
        <h1 className="text-3xl font-bold text-[#0E3B43]">{t('placeholder.title')}</h1>
        <p className="mt-3 text-[#0E3B43]">{t('placeholder.message')}</p>
      </div>
    </main>
  )
}
