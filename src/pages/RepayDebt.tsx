import { useAction, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { api } from '../../convex/_generated/api'
import BackLink from '../components/BackLink'
import PayPanel from '../components/PayPanel'
import { formatDay } from '../lib/format'

type ToRepay = NonNullable<FunctionReturnType<typeof api.debts.toRepay>>

/** Repays one debt in full, by wallet or card. */
export default function RepayDebt() {
  const { t } = useTranslation()
  const { debtId = '' } = useParams()
  const debt = useQuery(api.debts.toRepay, { debtId })
  const debts = useQuery(api.debts.listMine)

  if (debt === undefined || debts === undefined) return <p>{t('app.loading')}</p>
  return (
    <div className="flex flex-col gap-4">
      <BackLink label={t('nav.dashboard')} to="/dashboard" />
      {debt === null ? (
        <p>{t('errors.debtNotFound')}</p>
      ) : (
        <Repay key={debt.id} debt={debt} others={debts.filter((d) => d.id !== debt.id).length} />
      )}
    </div>
  )
}

function Repay({ debt, others }: { debt: ToRepay; others: number }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const repayFromWallet = useAction(api.paymentsActions.repayDebtFromWallet)
  const openDebt = useAction(api.paymentsActions.openDebt)
  // As it was before paying: the live one goes to $0 while this screen is open.
  const [before] = useState(debt)
  const { id: debtId } = before
  if (before.owedCents === 0) return <p>{t('errors.debtRepaid')}</p>

  function openDashboard() {
    void navigate('/dashboard', { replace: true, state: { notice: others === 0 ? 'debt.doneLast' : 'debt.done' } })
  }

  return (
    <PayPanel
      title={t('debt.repayTitle', { name: before.creditorName })}
      groupName={before.groupName}
      note={t('debt.from', { date: formatDay(before.at) })}
      // A pot can lower it while this screen is open.
      amountCents={debt.owedCents || before.owedCents}
      payFromWallet={async () => {
        await repayFromWallet({ debtId })
        openDashboard()
      }}
      openCardPayment={() => openDebt({ debtId })}
      onRecorded={openDashboard}
      toWalletReason={t('pay.toWalletDebt')}
    />
  )
}
