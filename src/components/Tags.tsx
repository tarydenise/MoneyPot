import { useTranslation } from 'react-i18next'
import ChangingText from './ChangingText'

type Status = 'joining' | 'active' | 'completed' | 'cancelled'

/** A group's status. */
export function StatusChip({ status, onDark = false }: { status: Status; onDark?: boolean }) {
  const { t } = useTranslation()
  return (
    <span
      className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${
        onDark ? 'bg-gold/20 text-gold' : 'bg-chip text-chip-text'
      }`}
    >
      <ChangingText value={t(`groupStatus.${status}`)} />
    </span>
  )
}

export function OrganizerTag() {
  const { t } = useTranslation()
  return (
    <span className="inline-block rounded-full border-2 border-teal-tag bg-white px-2.5 text-sm font-semibold text-teal-tag">
      {t('group.organizer')}
    </span>
  )
}
