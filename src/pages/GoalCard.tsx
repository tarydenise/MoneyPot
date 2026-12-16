import { useQuery } from 'convex/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { api } from '../../convex/_generated/api'
import BackLink from '../components/BackLink'
import Button from '../components/Button'
import GoalCardImage from '../components/GoalCardImage'
import GoalEditor from '../components/GoalEditor'
import { DownloadIcon, PencilIcon } from '../components/Icons'
import InfoTip from '../components/InfoTip'
import { downloadGoalCard } from '../lib/goalCardImage'

type Status = 'downloading' | 'downloaded' | 'downloadFailed' | 'saved' | 'removed' | null

/**
 * SR5 (Member Goals and Goal Card): the goal card (Figure 16), offered once the
 * member has received the pot in the group. Edit changes the goal itself, until
 * the group is Completed; Download always works.
 */
export default function GoalCard() {
  const { t } = useTranslation()
  const { groupId = '' } = useParams()
  const card = useQuery(api.goals.card, { groupId })
  const image = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  if (card === undefined) return <p>{t('app.loading')}</p>
  if (card === null) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink label={t('nav.dashboard')} to="/dashboard" />
        <p>{t('goalCard.notYet')}</p>
      </div>
    )
  }

  async function onDownload() {
    setStatus('downloading')
    try {
      await downloadGoalCard(image.current!)
      setStatus('downloaded')
    } catch {
      setStatus('downloadFailed')
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4">
      <BackLink label={card.groupName} to={`/groups/${card.groupId}`} />
      <h1 className="text-3xl font-bold">{t('goalCard.title')}</h1>

      {card.goal === null ? (
        <p>{t(card.canEdit ? 'goalCard.addGoal' : 'goalCard.noGoalLocked')}</p>
      ) : (
        <div className="mx-auto w-full max-w-[340px] rounded-3xl shadow-xl shadow-teal-dark/25">
          <GoalCardImage ref={image} title={card.goal.title} icon={card.goal.icon} />
        </div>
      )}

      {editing ? (
        <GoalEditor
          groupId={card.groupId}
          goal={card.goal}
          onDone={(result) => {
            setEditing(false)
            setStatus(result)
          }}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {!card.canEdit && <InfoTip label={t('organizer.about', { action: t('goalCard.edit') })} text={t('errors.goalLocked')} />}
            <Button
              className="inline-flex min-w-0 flex-1 items-center justify-center gap-2 py-3"
              disabled={!card.canEdit}
              onClick={() => {
                setStatus(null)
                setEditing(true)
              }}
            >
              <PencilIcon className="size-4 shrink-0" />
              {t('goalCard.edit')}
            </Button>
          </div>
          <Button
            variant="main"
            className="inline-flex min-w-0 items-center justify-center gap-2 py-3"
            disabled={card.goal === null || status === 'downloading'}
            onClick={() => void onDownload()}
          >
            <DownloadIcon className="size-4 shrink-0" />
            {t('goalCard.downloadShort')}
          </Button>
        </div>
      )}

      {status !== null && (
        <p
          role={status === 'downloadFailed' ? 'alert' : 'status'}
          className={`font-semibold ${status === 'downloadFailed' ? 'text-error' : ''}`}
        >
          {t(status === 'saved' || status === 'removed' ? `goal.${status}` : `goalCard.${status}`)}
        </p>
      )}
    </div>
  )
}
