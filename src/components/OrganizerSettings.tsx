import { useMutation } from 'convex/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { MEMBERS_MIN } from '../../convex/lib/groupRules'
import { errorKey } from '../lib/errors'
import { formatMoney } from '../lib/format'
import Button from './Button'
import Card from './Card'
import ConfirmDialog from './ConfirmDialog'
import InfoTip from './InfoTip'

type Props = { groupId: Id<'groups'>; joined: number; contributionCents: number }

/** The organizer's Close joining and Cancel group, shown only while Joining. */
export default function OrganizerSettings({ groupId, joined, contributionCents }: Props) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const closeJoining = useMutation(api.groups.closeJoining)
  const cancel = useMutation(api.groups.cancel)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canStart = joined >= MEMBERS_MIN

  async function run(action: typeof closeJoining | typeof cancel, notice: string) {
    setConfirming(false)
    setBusy(true)
    setError(null)
    try {
      await action({ groupId })
      // The confirmation and the changed values are at the top of the page.
      void navigate(`/groups/${groupId}`, { replace: true, state: { notice } })
      window.scrollTo({ top: 0 })
    } catch (err) {
      setError(errorKey(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <h2 className="text-xl font-bold">{t('organizer.title')}</h2>
      <div className="mt-4 flex items-center gap-3">
        <InfoTip
          label={t('organizer.about', { action: t('organizer.closeJoining') })}
          text={
            canStart
              ? t('organizer.closeJoiningTip', { members: joined, fullPot: formatMoney(contributionCents * joined) })
              : t('organizer.closeJoiningMin', { min: MEMBERS_MIN })
          }
        />
        <Button className="flex-1" disabled={!canStart || busy} onClick={() => void run(closeJoining, 'organizer.started')}>
          {t('organizer.closeJoining')}
        </Button>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <InfoTip label={t('organizer.about', { action: t('organizer.cancelGroup') })} text={t('organizer.cancelGroupTip')} />
        <Button className="flex-1" disabled={busy} onClick={() => setConfirming(true)}>
          {t('organizer.cancelGroup')}
        </Button>
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 font-semibold text-error">
          {t(error)}
        </p>
      )}
      {confirming && (
        <ConfirmDialog
          title={t('organizer.confirmTitle')}
          confirmLabel={t('organizer.cancelGroup')}
          dismissLabel={t('organizer.keepGroup')}
          onConfirm={() => void run(cancel, 'organizer.cancelled')}
          onDismiss={() => setConfirming(false)}
        >
          {t('organizer.confirmBody')}
        </ConfirmDialog>
      )}
    </Card>
  )
}
