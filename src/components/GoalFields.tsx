import { useTranslation } from 'react-i18next'
import { GOAL_ICONS, GOAL_TITLE_MAX, type Goal } from '../../convex/lib/goalRules'
import { GoalIcon } from './Icons'

type Props = { id: string; value: Goal; onChange: (goal: Goal) => void; error?: string }

/**
 * SR5 (Member Goals and Goal Card): a goal's title and line icon (Figure 12).
 * Used on the invite page and wherever a member edits their goal.
 */
export default function GoalFields({ id, value, onChange, error }: Props) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-3">
      <input
        id={id}
        value={value.title}
        maxLength={GOAL_TITLE_MAX}
        placeholder={t('goal.placeholder')}
        aria-label={t('goal.titleLabel')}
        aria-invalid={error !== undefined}
        onChange={(e) => onChange({ ...value, title: e.target.value })}
        className={`w-full min-w-0 rounded-xl border-2 px-4 py-3 outline-none ${
          error === undefined ? 'border-outline bg-white focus:border-teal-dark' : 'border-error bg-error-soft'
        }`}
      />
      {error !== undefined && (
        <p role="alert" className="text-sm font-semibold text-error">
          {error}
        </p>
      )}
      <div role="radiogroup" aria-label={t('goal.iconsLabel')} className="grid grid-cols-8 gap-1.5 sm:gap-2">
        {GOAL_ICONS.map((icon) => {
          const checked = value.icon === icon
          return (
            <button
              key={icon}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={t(`goalCard.icons.${icon}`)}
              title={t(`goalCard.icons.${icon}`)}
              onClick={() => onChange({ ...value, icon })}
              className={`flex aspect-square items-center justify-center rounded-xl border-2 transition ${
                checked ? 'border-teal-dark bg-selected' : 'border-outline bg-white hover:bg-aqua'
              }`}
            >
              <GoalIcon icon={icon} className="size-5 sm:size-6" />
            </button>
          )
        })}
      </div>
    </div>
  )
}
