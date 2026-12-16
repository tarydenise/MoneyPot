import type { FunctionReturnType } from 'convex/server'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { api } from '../../convex/_generated/api'
import Button from './Button'
import GoalEditor from './GoalEditor'
import { DownloadIcon, GoalIcon } from './Icons'

type GroupPage = NonNullable<FunctionReturnType<typeof api.groups.page>>

/**
 * SR5: shown once the member has received the pot in this group (Figure 14).
 * It opens the goal card screen, where the image is made and downloaded.
 */
export default function GoalCardPanel({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const goal = group.members.find((m) => m.isMe)?.goal ?? null

  return (
    <section className="min-w-0 rounded-3xl border-2 border-gold bg-gradient-to-br from-[#fdf3d6] to-[#fbe7b0] p-5">
      <h2 className="text-xl font-bold">{t(goal === null ? 'goalCard.title' : 'goalCard.ready')}</h2>
      {goal !== null ? (
        <>
          <p className="mt-2 flex items-center gap-2">
            <GoalIcon icon={goal.icon} className="size-5 shrink-0" />
            <span className="min-w-0 break-words">{goal.title}</span>
          </p>
          <Link
            to={`/groups/${group.id}/goal-card`}
            className="mt-4 inline-flex items-center gap-2 rounded-full border-2 border-teal-dark bg-teal-dark px-5 py-2 font-semibold text-white hover:brightness-125"
          >
            <DownloadIcon className="size-4" />
            {t('goalCard.download')}
          </Link>
        </>
      ) : !group.canEditGoal ? (
        <p className="mt-2">{t('goalCard.noGoalLocked')}</p>
      ) : editing ? (
        <div className="mt-3">
          <GoalEditor groupId={group.id} goal={null} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <>
          <p className="mt-2">{t('goalCard.addGoal')}</p>
          <Button variant="small" className="mt-4" onClick={() => setEditing(true)}>
            {t('goal.set')}
          </Button>
        </>
      )}
    </section>
  )
}
