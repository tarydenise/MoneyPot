import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import BackLink from '../components/BackLink'
import Card from '../components/Card'
import Changing from '../components/Changing'
import { formatDateTime, formatMoney } from '../lib/format'

type Transaction = FunctionReturnType<typeof api.transactions.listMine>[number]

/** The user's own money entries, newest first. No one else sees them. */
export default function TransactionHistory() {
  const { t } = useTranslation()
  const me = useQuery(api.users.me)
  const transactions = useQuery(api.transactions.listMine)
  if (!me || transactions === undefined) return <p>{t('app.loading')}</p>
  return (
    <div className="flex flex-col gap-4">
      <BackLink label={t('nav.dashboard')} to="/dashboard" />
      <h1 className="text-3xl font-bold">{t('nav.history')}</h1>
      <section className="panel-teal rounded-3xl p-6 text-white">
        <h2 className="font-sans text-sm font-semibold tracking-widest text-outline uppercase">{t('dashboard.wallet')}</h2>
        <p className="mt-1 font-display text-3xl font-bold">
          {formatMoney(me.walletCents)}
        </p>
      </section>
      <Card>
        {transactions.length === 0 ? (
          <p>{t('transactions.empty')}</p>
        ) : (
          <>
            <table className="hidden w-full text-left md:table">
              <thead className="border-b-2 border-outline text-sm text-muted">
                <tr>
                  {['type', 'group', 'date', 'source'].map((column) => (
                    <th key={column} className="pr-4 pb-2 font-semibold">
                      {t(`transactions.${column}`)}
                    </th>
                  ))}
                  <th className="pb-2 text-right font-semibold">{t('transactions.amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-aqua">
                {transactions.map((item) => (
                  <tr key={item.id}>
                    <td className="py-3 pr-4">
                      <span className="flex flex-wrap items-center gap-2 font-semibold">
                        {typeOf(t, item)}
                        <WithdrawalStatus item={item} />
                      </span>
                    </td>
                    <td className="max-w-60 pr-4 break-words">
                      {item.groupName ?? (item.kind === 'withdrawal' ? t('transactions.toBank') : '—')}
                    </td>
                    <td className="pr-4 whitespace-nowrap">{formatDateTime(item.at)}</td>
                    <td className="pr-4">{t(`transactions.sources.${item.source}`)}</td>
                    <td className="text-right">
                      <Amount item={item} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-aqua md:hidden">
              {transactions.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{typeOf(t, item)}</p>
                    <p className="text-sm break-words text-muted">
                      {[
                        t(`transactions.sources.${item.source}`),
                        item.kind === 'withdrawal' ? t('transactions.toBank') : item.groupName,
                        formatDateTime(item.at),
                      ]
                        .filter((part) => part !== null)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Amount item={item} />
                    <WithdrawalStatus item={item} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  )
}

/** The entry's label, with "· autopay" when SR1 (Autopay) paid it. */
function typeOf(t: TFunction, item: Transaction) {
  const label = t(`money.${item.kind}`)
  return item.autopay ? t('transactions.autopay', { label }) : label
}

function Amount({ item }: { item: Transaction }) {
  return (
    <span className={`font-semibold whitespace-nowrap ${item.incoming ? 'text-paid' : ''}`}>
      {item.incoming ? '+' : '−'}
      {formatMoney(item.amountCents)}
    </span>
  )
}

const STATUS_STYLES = {
  pending: 'bg-chip text-chip-text',
  complete: 'bg-paid-soft text-paid',
  refused: 'bg-error-soft text-error',
}

/** Pending, then Complete or Refused, on a withdrawal only. */
function WithdrawalStatus({ item }: { item: Transaction }) {
  const { t } = useTranslation()
  if (item.withdrawalStatus === undefined) return null
  return (
    <span className={`rounded-full px-3 py-0.5 text-sm font-semibold ${STATUS_STYLES[item.withdrawalStatus]}`}>
      <Changing value={t(`transactions.status.${item.withdrawalStatus}`)} />
    </span>
  )
}
