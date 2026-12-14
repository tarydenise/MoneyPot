import { useQuery } from 'convex/react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { api } from '../../convex/_generated/api'
import { formatDay, formatMoney } from '../lib/format'
import Avatar from './Avatar'
import Button from './Button'
import Card from './Card'
import ChangingMoney from './ChangingMoney'
import { CheckIcon } from './Icons'

/** The user's debts, oldest first, with what's still owed on each. No one else sees them. */
export default function Debts() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const debts = useQuery(api.debts.listMine)
  if (debts === undefined) return null
  if (debts.length === 0) {
    return (
      <Card>
        <h2 className="text-xl font-bold">{t('debt.title')}</h2>
        <div className="flex flex-col items-center px-2 py-4 text-center">
          <span className="flex size-16 items-center justify-center rounded-full bg-paid-soft text-paid">
            <CheckIcon className="size-7" />
          </span>
          <p className="mt-3 font-semibold">{t('debt.none')}</p>
          <p className="mt-1 text-sm text-muted">{t('debt.noneNote')}</p>
        </div>
      </Card>
    )
  }
  const totalCents = debts.reduce((sum, debt) => sum + debt.owedCents, 0)
  return (
    <section className="min-w-0 rounded-3xl border-2 border-error/40 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-xl font-bold">{t('debt.title')}</h2>
        <span className="font-semibold text-error">{t('debt.total', { amount: formatMoney(totalCents) })}</span>
      </div>
      <p className="text-sm text-muted">{t('debt.note')}</p>
      <ul className="mt-2 divide-y divide-error/20">
        {debts.map((debt) => (
          <li key={debt.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <Avatar name={debt.creditorName} />
            <div className="min-w-16 flex-1">
              <p className="font-semibold break-words">{debt.creditorName}</p>
              <p className="text-sm break-words text-muted">
                {debt.groupName} · {formatDay(debt.at)}
              </p>
            </div>
            <span className="ml-auto flex items-center gap-3">
              <span className="font-semibold text-error">
                <ChangingMoney cents={debt.owedCents} />
              </span>
              <Button
                variant="small"
                aria-label={t('debt.repayTo', { name: debt.creditorName, amount: formatMoney(debt.owedCents) })}
                onClick={() => void navigate(`/debts/${debt.id}/repay`)}
              >
                {t('debt.repay')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
