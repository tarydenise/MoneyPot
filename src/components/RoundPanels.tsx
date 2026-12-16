import type { FunctionReturnType } from 'convex/server'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import type { api } from '../../convex/_generated/api'
import { formatMoney, formatPayoutTime } from '../lib/format'
import Autopay from './Autopay'
import Avatar from './Avatar'
import Button from './Button'
import Card from './Card'
import Changing from './Changing'
import { CheckIcon, StarIcon } from './Icons'

type GroupPage = NonNullable<FunctionReturnType<typeof api.groups.page>>

const MARK = 'inline-flex size-5 shrink-0 items-center justify-center rounded-full'

const PaidMark = () => (
  <span aria-hidden="true" className={`${MARK} bg-paid text-white`}>
    <CheckIcon className="size-3.5" />
  </span>
)
const UnpaidMark = () => <span aria-hidden="true" className={`${MARK} border-2 border-gray-400 bg-white`} />
const ReceivedMark = () => (
  <span aria-hidden="true" className={`${MARK} bg-gold text-teal-dark`}>
    <StarIcon className="size-3.5" />
  </span>
)

/** This round: who has paid, and who has already received the pot. */
export function ThisRound({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  if (group.nextPayout === null) return null
  const paid = group.members.filter((m) => m.paidThisRound).length
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-xl font-bold">
          {t('group.round', { round: group.nextPayout.round, total: group.memberCount })}
        </h2>
        <span className="font-semibold text-muted">
          {t('round.paidOf', { paid, total: group.members.length })}
        </span>
      </div>
      <p className="mt-1 text-muted">{t('round.due', { time: formatPayoutTime(group.nextPayout.dueAt) })}</p>
      <ul className="mt-4 flex flex-wrap gap-x-3 gap-y-4">
        {group.members.map((member) => (
          <li key={member.id} className="w-16 text-center">
            <span className="relative inline-block">
              <Avatar name={member.name} className={`size-12 ${member.receivedPot ? 'ring-3 ring-gold' : ''}`} />
              {member.receivedPot && (
                <span className="absolute -top-1.5 -left-1.5 flex rounded-full border-2 border-white">
                  <ReceivedMark />
                </span>
              )}
              <span className="absolute -right-1.5 -bottom-1.5 flex rounded-full border-2 border-white">
                {member.paidThisRound ? <PaidMark /> : <UnpaidMark />}
              </span>
            </span>
            <span className="mt-1.5 block truncate text-sm" title={member.name}>
              {member.name}
            </span>
            <span className="sr-only">
              {t(member.paidThisRound ? 'round.paid' : 'round.unpaid')}
              {member.receivedPot && `, ${t('round.received')}`}
            </span>
          </li>
        ))}
      </ul>
      <p aria-hidden="true" className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-semibold text-muted">
        <span className="flex items-center gap-1.5">
          <PaidMark /> {t('round.paid')}
        </span>
        <span className="flex items-center gap-1.5">
          <UnpaidMark /> {t('round.unpaid')}
        </span>
        <span className="flex items-center gap-1.5">
          <ReceivedMark /> {t('round.received')}
        </span>
      </p>
    </Card>
  )
}

const STATUS_STYLES = {
  paid: 'bg-paid-soft text-paid',
  unpaid: 'bg-unpaid-soft text-unpaid',
  missed: 'bg-chip text-chip-text',
}

/** The member's own contributions, with Pay for the current round and autopay. No one else sees this. */
export function MyContributions({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  if (group.myContributions.length === 0) return null
  const unpaid = group.myContributions.find((c) => c.status === 'unpaid')
  return (
    <Card>
      <h2 className="text-xl font-bold">{t('contribution.mine')}</h2>
      <p className="text-sm text-muted">{t('contribution.onlyYou')}</p>
      <ul className="mt-2 divide-y divide-aqua">
        {group.myContributions.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span>{t('contribution.round', { round: c.round })}</span>
            <span className={`rounded-full px-3 py-1 text-sm font-semibold ${STATUS_STYLES[c.status]}`}>
              <Changing
                value={t(`contribution.${c.status === 'missed' && c.coveredByDeposit ? 'missedCovered' : c.status}`)}
              />
            </span>
          </li>
        ))}
      </ul>
      {unpaid !== undefined && (
        <Button className="mt-2 w-full" onClick={() => void navigate(`/contributions/${unpaid.id}/pay`)}>
          {t('pay.button', { amount: formatMoney(group.contributionCents) })}
        </Button>
      )}
      {group.status === 'active' && group.nextPayout !== null && <Autopay group={group} />}
    </Card>
  )
}
