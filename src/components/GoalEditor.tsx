import { useMutation } from 'convex/react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { DEFAULT_GOAL_ICON, type Goal } from '../../convex/lib/goalRules'
import { errorKey } from '../lib/errors'
import Button from './Button'
import GoalFields from './GoalFields'

type Props = {
  groupId: Id<'groups'>
  goal: Goal | null
  /** After saving: whether the goal was removed. Also on Cancel, with null. */
  onDone: (saved: 'saved' | 'removed' | null) => void
}

/**
 * SR5: sets, changes or removes the member's own goal in a group. A blank
 * title removes it. The server refuses once the group is Completed or Cancelled.
 */
export default function GoalEditor({ groupId, goal, onDone }: Props) {
  const { t } = useTranslation()
  const setGoal = useMutation(api.goals.set)
  const [value, setValue] = useState<Goal>(goal ?? { title: '', icon: DEFAULT_GOAL_ICON })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(undefined)
    try {
      await setGoal({ groupId, goal: value })
      onDone(value.title.trim() === '' ? 'removed' : 'saved')
    } catch (err) {
      setError(t(errorKey(err)))
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3">
      <GoalFields id={`goal-${groupId}`} value={value} onChange={setValue} error={error} />
      {goal !== null && <p className="text-sm text-muted">{t('goal.emptyRemoves')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="small" disabled={saving}>
          {t('goal.save')}
        </Button>
        <Button type="button" disabled={saving} onClick={() => onDone(null)}>
          {t('goal.cancel')}
        </Button>
      </div>
    </form>
  )
}
