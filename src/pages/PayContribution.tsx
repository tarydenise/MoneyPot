import { useAction, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { api } from '../../convex/_generated/api'
import BackLink from '../components/BackLink'
import PayPanel from '../components/PayPanel'
import { formatPayoutTime } from '../lib/format'

type ToPay = NonNullable<FunctionReturnType<typeof api.contributions.toPay>>

/** Pays the member's contribution for a round, by wallet or card. */
export default function PayContribution() {
  const { t } = useTranslation()
  const { contributionId = '' } = useParams()
  const contribution = useQuery(api.contributions.toPay, { contributionId })

  if (contribution === undefined) return <p>{t('app.loading')}</p>
  if (contribution === null) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink label={t('nav.dashboard')} to="/dashboard" />
        <p>{t('errors.contributionNotFound')}</p>
      </div>
    )
  }
  return <Pay key={contribution.id} contribution={contribution} />
}

function Pay({ contribution }: { contribution: ToPay }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const payFromWallet = useAction(api.paymentsActions.payContributionFromWallet)
  const openContribution = useAction(api.paymentsActions.openContribution)
  // As it was before paying: the live one turns Paid while this screen is open.
  const [before] = useState(contribution)
  const { id: contributionId, groupId } = before

  // The group page shows the group balance going from its old value to the new one.
  function openGroup() {
    void navigate(`/groups/${groupId}`, {
      replace: true,
      state: { notice: 'contribution.done', balanceFrom: before.groupBalanceCents },
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink label={before.groupName} to={`/groups/${groupId}`} />
      {before.status !== 'unpaid' ? (
        <p>{t(before.status === 'paid' ? 'errors.contributionPaid' : 'errors.deadlinePassed')}</p>
      ) : (
        <PayPanel
          title={t('pay.contributionTitle', { round: before.round })}
          groupName={before.groupName}
          note={t('round.due', { time: formatPayoutTime(before.dueAt) })}
          amountCents={before.amountCents}
          payFromWallet={async () => {
            await payFromWallet({ contributionId })
            openGroup()
          }}
          openCardPayment={() => openContribution({ contributionId })}
          onRecorded={openGroup}
        />
      )}
    </div>
  )
}
