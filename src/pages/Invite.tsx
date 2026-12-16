import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { DEFAULT_GOAL_ICON, type Goal } from '../../convex/lib/goalRules'
import Avatar from '../components/Avatar'
import BackLink from '../components/BackLink'
import Button from '../components/Button'
import FrozenBanner from '../components/FrozenBanner'
import GoalFields from '../components/GoalFields'
import { LockIcon, PotOutline, ShieldIcon } from '../components/Icons'
import PayPanel from '../components/PayPanel'
import { StatusChip } from '../components/Tags'
import { errorKey } from '../lib/errors'
import { formatDollars, formatMoney } from '../lib/format'

type Review = NonNullable<FunctionReturnType<typeof api.invites.review>>

/** Review a group after entering its code, then accept and pay, or decline. */
export default function Invite() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { groupId = '' } = useParams()
  const review = useQuery(api.invites.review, { groupId })
  const acceptWithWallet = useMutation(api.invites.acceptWithWallet)
  const openJoin = useAction(api.paymentsActions.openJoin)
  // Kept while paying: the invite is gone as soon as the payment is recorded.
  const [paying, setPaying] = useState<Review | null>(null)
  // SR5: optional. Kept here so it's still filled in after going back from paying.
  const [goal, setGoal] = useState<Goal>({ title: '', icon: DEFAULT_GOAL_ICON })

  function openGroup(id: Id<'groups'>) {
    void navigate(`/groups/${id}`, { replace: true, state: { notice: 'group.joined' } })
  }

  if (paying !== null) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink label={paying.name} onClick={() => setPaying(null)} />
        <PayPanel
          title={t('pay.depositTitle')}
          groupName={paying.name}
          amountCents={paying.contributionCents}
          payFromWallet={async () => {
            await acceptWithWallet({ groupId: paying.groupId })
            openGroup(paying.groupId)
          }}
          openCardPayment={() => openJoin({ groupId: paying.groupId })}
          onRecorded={openGroup}
          toWalletReason={t('pay.toWalletJoin')}
        />
      </div>
    )
  }

  if (review === undefined) return <p>{t('app.loading')}</p>
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
      <BackLink label={t('nav.dashboard')} to="/dashboard" />
      {review === null ? <p>{t('invite.gone')}</p> : <ReviewCard review={review} goal={goal} onGoalChange={setGoal} onAccept={() => setPaying(review)} />}
    </div>
  )
}

type ReviewProps = { review: Review; goal: Goal; onGoalChange: (goal: Goal) => void; onAccept: () => void }

function ReviewCard({ review, goal, onGoalChange, onAccept }: ReviewProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const decline = useMutation(api.invites.decline)
  const setGoalOnInvite = useMutation(api.goals.setOnInvite)
  const me = useQuery(api.users.me)
  const [declining, setDeclining] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The goal is saved with the invite, and joins with the member once the security deposit is paid.
  async function onAcceptClick() {
    setAccepting(true)
    setError(null)
    try {
      await setGoalOnInvite({ groupId: review.groupId, goal })
      onAccept()
    } catch (err) {
      setError(t(errorKey(err)))
      setAccepting(false)
    }
  }

  async function onDecline() {
    setDeclining(true)
    setError(null)
    try {
      await decline({ groupId: review.groupId })
      void navigate('/dashboard', { replace: true, state: { notice: 'invite.declined' } })
    } catch (err) {
      setError(t(errorKey(err)))
      setDeclining(false)
    }
  }

  return (
    <>
      <section className="overflow-hidden rounded-3xl border-2 border-outline bg-white">
        <div className="panel-teal relative overflow-hidden p-6 text-white">
          <PotOutline className="absolute -top-4 -right-6 h-48 text-white/10" />
          <div className="relative">
            <p className="text-sm font-semibold tracking-wider text-outline uppercase">{t('invite.title')}</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h1 className="min-w-0 text-3xl font-bold break-words">{review.name}</h1>
              <StatusChip status="joining" onDark />
            </div>
            <p className="mt-4 flex flex-wrap items-baseline gap-x-3">
              <span className="text-outline">{t('group.fullPot')}</span>
              <span className="font-display text-3xl font-bold text-gold">{formatMoney(review.fullPotCents)}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 p-5">
          <Avatar name={review.organizerName} className="size-12" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold break-words">{review.organizerName}</p>
            <p className="text-sm text-muted">{t('group.organizer')}</p>
          </div>
          <span className="rounded-full bg-chip px-4 py-1.5 font-semibold text-chip-text">{t(`frequency.${review.frequency}`)}</span>
        </div>
        <dl className="grid grid-cols-3 divide-x divide-outline/50 border-t border-outline/50 py-4 text-center">
          <Fact label={t('group.contribution')} value={formatDollars(review.contributionCents)} />
          <Fact label={t('group.members')} value={t('group.joinedOf', { joined: review.joinedCount, total: review.memberCount })} />
          <Fact label={t('createGroup.rounds')} value={String(review.memberCount)} />
        </dl>
      </section>

      <p className="flex gap-3 rounded-2xl bg-selected p-4">
        <ShieldIcon className="size-6 shrink-0" />
        <span>
          <strong>{t('invite.depositAmount', { amount: formatMoney(review.contributionCents) })}</strong> {t('invite.depositNote')}
        </span>
      </p>

      <section className="flex flex-col gap-2">
        <label htmlFor="goal-title" className="font-display font-semibold">
          {t('goal.yourGoal')} <span className="font-sans font-normal text-muted">{t('goal.optional')}</span>
        </label>
        <GoalFields id="goal-title" value={goal} onChange={onGoalChange} />
      </section>

      {me?.isFrozen && <FrozenBanner />}
      {review.atGroupLimit && <p className="font-semibold">{t('errors.groupLimit')}</p>}
      {error !== null && (
        <p role="alert" className="font-semibold text-error">
          {error}
        </p>
      )}
      <Button
        variant={me?.isFrozen ? 'locked' : 'main'}
        disabled={!me || me.isFrozen || review.atGroupLimit || declining || accepting}
        onClick={() => void onAcceptClick()}
      >
        {me?.isFrozen && <LockIcon className="size-4" />}
        {t('invite.accept', { amount: formatMoney(review.contributionCents) })}
      </Button>
      <Button disabled={declining || accepting} onClick={() => void onDecline()}>
        {t('invite.decline')}
      </Button>
    </>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 px-1">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-lg font-bold">{value}</dd>
    </div>
  )
}
