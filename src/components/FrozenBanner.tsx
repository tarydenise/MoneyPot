import { useTranslation } from 'react-i18next'
import { FrozenIcon } from './Icons'

/** Only the Frozen user sees this, on their own screens. */
export default function FrozenBanner() {
  const { t } = useTranslation()
  return (
    <p role="status" className="flex gap-4 rounded-3xl border-2 border-error/40 bg-error-soft p-5">
      <FrozenIcon className="size-7 shrink-0 text-error" />
      <span>
        <strong className="text-error">{t('frozen.title')}</strong> {t('frozen.body')}
      </span>
    </p>
  )
}
