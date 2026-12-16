import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'
import { api } from '../../convex/_generated/api'
import { GROUP_LIMIT } from '../../convex/lib/groupRules'
import Avatar from '../components/Avatar'
import Button from '../components/Button'
import Card from '../components/Card'
import Changing from '../components/Changing'
import Debts from '../components/Debts'
import DemoMenu from '../components/DemoMenu'
import FrozenBanner from '../components/FrozenBanner'
import { CheckIcon, LockIcon, PotOutline } from '../components/Icons'
import Notice from '../components/Notice'
import { OrganizerTag, StatusChip } from '../components/Tags'
import { useNow } from '../lib/clock'
import { savedTourStep, startTour, type Tour } from '../lib/tour'
import { errorKey } from '../lib/errors'
import { formatDateTime, formatDay, formatDollars, formatMoney, formatPayoutTime } from '../lib/format'

export default function Dashboard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useQuery(api.users.me)
  const mine = useQuery(api.groups.listMine)
  // The tour waits for every panel it points at.
  const invites = useQuery(api.invites.listMine)
  const debts = useQuery(api.debts.listMine)
  useOnboardingTour(me !== undefined && me !== null && mine !== undefined && invites !== undefined && debts !== undefined, me?.tourPending === true)
  if (!me || mine === undefined) return <p>{t('app.loading')}</p>
  const atLimit = mine.openCount >= GROUP_LIMIT

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-3xl font-bold break-words">{t('dashboard.greeting', { name: me.name })}</h1>
      <Notice />
      {me.isFrozen && <FrozenBanner />}

      <div className="grid items-start gap-5 lg:grid-cols-[2.3fr_1fr]">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="panel-teal relative overflow-hidden rounded-3xl p-6 text-white sm:p-8">
            <PotOutline className="absolute -top-4 -right-6 h-56 text-white/10" />
            <div className="relative flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-sans text-sm font-semibold tracking-widest text-outline uppercase">
                  {t('dashboard.wallet')}
                </h2>
                <p className="mt-2 font-display text-4xl font-bold sm:text-5xl">
                  {formatMoney(me.walletCents)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  data-tour="withdraw"
                  variant={me.isFrozen ? 'locked' : 'main'}
                  disabled={me.isFrozen}
                  className="px-7 py-2.5 text-lg"
                  onClick={() => void navigate('/withdraw')}
                >
                  {me.isFrozen && <LockIcon className="size-4" />}
                  {t('dashboard.withdraw')}
                </Button>
                <Button className="px-7 py-2.5 text-lg text-white hover:bg-white/10" onClick={() => void navigate('/transactions')}>
                  {t('nav.history')}
                </Button>
              </div>
            </div>
            {me.isFrozen && <p className="relative mt-3 text-sm text-white/85">{t('frozen.unavailable')}</p>}
          </section>

          <div className="grid gap-5 md:grid-cols-[1fr_1.6fr]">
            <Card tour="create">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-bold">{t('dashboard.createGroup')}</h2>
                <Button
                  variant={me.isFrozen ? 'locked' : 'small'}
                  disabled={atLimit || me.isFrozen}
                  onClick={() => void navigate('/groups/new')}
                >
                  {me.isFrozen && <LockIcon className="size-4" />}
                  {t('dashboard.create')}
                </Button>
              </div>
              {me.isFrozen && <FrozenNote />}
              {atLimit && !me.isFrozen && <p className="mt-2 text-sm">{t('errors.groupLimit')}</p>}
            </Card>
            <JoinGroup frozen={me.isFrozen} />
          </div>
          {me.isFrozen && <Debts />}

          <Card>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-bold">{t('dashboard.myGroups')}</h2>
              <span className="text-muted">
                {t('dashboard.openGroups', { open: mine.openCount, limit: GROUP_LIMIT })}
              </span>
            </div>
            {mine.groups.length === 0 ? (
              <p className="mt-3">{t('dashboard.noGroups')}</p>
            ) : (
              <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {mine.groups.map((group) => (
                  <li key={group.id} className="min-w-0">
                    <GroupCard group={group} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <PendingInvites />
          <UnpaidContributions groups={mine.groups} />
          {!me.isFrozen && <Debts />}
        </div>
      </div>

      <Clock tAt={me.clock.tAt} />
      {me.isAdmin && <DemoMenu />}
    </div>
  )
}

/**
 * SR3 (Onboarding Tour) launches here, once every panel has loaded: once after
 * sign-up (the server clears the flag as it opens), from "Take the Tour" in the
 * help menu, or at the saved step after a refresh.
 */
function useOnboardingTour(ready: boolean, pending: boolean) {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const claimTour = useMutation(api.users.claimTour)
  const tour = useRef<Tour | null>(null)
  const claiming = useRef(false)
  const mounted = useRef(false)
  const requested = (location.state as { tour?: boolean } | null)?.tour === true

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      tour.current?.leave()
      tour.current = null
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    const open = (at: number) => {
      if (tour.current?.isActive()) return
      tour.current = startTour(t, at)
    }
    if (requested) {
      // Clear the request so a refresh doesn't relaunch from step 1.
      void navigate('.', { replace: true, state: null })
      tour.current?.leave()
      tour.current = null
      open(0)
      return
    }
    const saved = savedTourStep()
    if (saved !== null) return open(saved)
    if (pending && !claiming.current) {
      claiming.current = true
      claimTour()
        .then((launch) => {
          if (launch && mounted.current) open(0)
        })
        .catch(() => {})
    }
  }, [ready, pending, requested, t, navigate, claimTour])
}

function FrozenNote() {
  const { t } = useTranslation()
  return <p className="mt-2 text-sm text-error">{t('frozen.unavailable')}</p>
}

/** Join group: an invite code opens the group's details to review. */
function JoinGroup({ frozen }: { frozen: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const enterCode = useMutation(api.invites.enterCode)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { groupId, isMember } = await enterCode({ code })
      void navigate(isMember ? `/groups/${groupId}` : `/invites/${groupId}`)
    } catch (err) {
      setError(t(errorKey(err)))
      setBusy(false)
    }
  }

  return (
    <Card tour="join">
      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
        <label htmlFor="invite-code" className="font-display text-xl font-bold">
          {t('dashboard.joinGroup')}
        </label>
        <div className="flex min-w-56 flex-1 items-center gap-2">
          <input
            id="invite-code"
            disabled={frozen}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t('dashboard.codePlaceholder')}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={error !== null}
            className={`w-full min-w-0 rounded-xl border-2 border-dashed px-3 py-2 outline-none placeholder:text-muted focus:border-teal-dark disabled:cursor-not-allowed disabled:bg-gray-100 ${
              error === null ? 'border-teal-tag' : 'border-error bg-error-soft'
            }`}
          />
          <Button type="submit" variant={frozen ? 'locked' : 'small'} disabled={frozen || busy || code.trim() === ''}>
            {frozen && <LockIcon className="size-4" />}
            {t('dashboard.join')}
          </Button>
        </div>
      </form>
      {frozen && <FrozenNote />}
      {error !== null && (
        <p role="alert" className="mt-2 text-sm font-semibold text-error">
          {error}
        </p>
      )}
    </Card>
  )
}

function PendingInvites() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const invites = useQuery(api.invites.listMine)
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{t('dashboard.invites')}</h2>
        {invites !== undefined && invites.length > 0 && (
          <span className="rounded-full bg-gold/30 px-3 py-0.5 font-semibold">{invites.length}</span>
        )}
      </div>
      {invites !== undefined && invites.length === 0 && <p className="mt-3 text-muted">{t('dashboard.noInvites')}</p>}
      <ul className="mt-3 flex flex-col gap-3">
        {invites?.map((invite) => (
          <li key={invite.groupId} className="flex items-center gap-3 rounded-2xl bg-aqua/60 p-3">
            <Avatar name={invite.organizerName} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold break-words">{invite.name}</p>
              <p className="text-sm break-words text-muted">
                {t('dashboard.inviteLine', {
                  organizer: invite.organizerName,
                  amount: formatDollars(invite.contributionCents),
                  frequency: t(`frequency.${invite.frequency}`),
                })}
              </p>
            </div>
            <Button className="shrink-0" onClick={() => void navigate(`/invites/${invite.groupId}`)}>
              {t('dashboard.review')}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

type GroupSummary = FunctionReturnType<typeof api.groups.listMine>['groups'][number]

/** The user's Unpaid contributions for the current rounds, the next one due first. */
function UnpaidContributions({ groups }: { groups: GroupSummary[] }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const unpaid = groups
    .flatMap(({ id, name, contributionCents, nextPayout, myContribution }) =>
      nextPayout !== null && myContribution?.status === 'unpaid'
        ? [{ id, name, contributionCents, dueAt: nextPayout.dueAt, contributionId: myContribution.id }]
        : [],
    )
    .sort((a, b) => a.dueAt - b.dueAt)
  return (
    <Card tour="unpaid">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{t('dashboard.unpaid')}</h2>
        {unpaid.length > 0 && <span className="rounded-full bg-gold/30 px-3 py-0.5 font-semibold">{unpaid.length}</span>}
      </div>
      {unpaid.length === 0 && <p className="mt-3 text-muted">{t('dashboard.noUnpaid')}</p>}
      <ul className="mt-3 flex flex-col gap-3">
        {unpaid.map((item) => (
          <li key={item.id} className="flex items-center gap-3 rounded-2xl bg-unpaid-soft p-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold break-words">{item.name}</p>
              <p className="text-sm text-muted">
                {t('dashboard.unpaidLine', {
                  amount: formatMoney(item.contributionCents),
                  time: formatPayoutTime(item.dueAt),
                })}
              </p>
            </div>
            <Button
              variant="small"
              className="shrink-0"
              aria-label={t('dashboard.payFor', { group: item.name })}
              onClick={() => void navigate(`/contributions/${item.contributionId}/pay`)}
            >
              {t('dashboard.pay')}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function GroupCard({ group }: { group: GroupSummary }) {
  const { t } = useTranslation()
  const extra = group.joinedCount - group.memberNames.length
  return (
    <Link to={`/groups/${group.id}`} className="block h-full rounded-2xl border-2 border-outline p-4 hover:bg-aqua/40">
      <div className="flex items-center justify-between gap-2">
        <StatusChip status={group.status} />
        <span className="flex -space-x-2">
          {group.memberNames.map((name, i) => (
            <Avatar key={i} name={name} className="size-8 border-2 border-white text-xs" />
          ))}
          {extra > 0 && (
            <span className="inline-flex size-8 items-center justify-center rounded-full border-2 border-white bg-avatar text-xs font-semibold">
              +{extra}
            </span>
          )}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 text-lg font-bold break-words">{group.name}</h3>
        {group.isOrganizer && <OrganizerTag />}
      </div>
      <p className="mt-1 text-muted">
        {t(`frequency.${group.frequency}`)} · {formatDollars(group.contributionCents)}
        {group.status === 'joining' &&
          ` · ${t('group.membersJoined', { joined: group.joinedCount, total: group.memberCount })}`}
        {group.nextPayout !== null &&
          ` · ${t('group.round', { round: group.nextPayout.round, total: group.memberCount })}`}
      </p>
      {group.status === 'joining' && (
        <>
          <p className="mt-3 rounded-xl bg-chip px-4 py-2.5 font-semibold text-chip-text">{t('group.waiting')}</p>
          <p className="mt-3 text-sm text-muted">{t('group.cancels', { date: formatDay(group.cancelsAt) })}</p>
        </>
      )}
      {group.nextPayout !== null && group.myContribution !== null && (
        <p
          className={`mt-3 flex items-center gap-1.5 rounded-xl px-4 py-2.5 font-semibold ${
            group.myContribution.status === 'paid' ? 'bg-paid-soft text-paid' : 'bg-unpaid-soft text-unpaid'
          }`}
        >
          {group.myContribution.status === 'paid' && <CheckIcon className="size-4 shrink-0" />}
          <span className="min-w-0">
            <Changing
              value={
                group.myContribution.status === 'paid'
                  ? t('contribution.paid')
                  : t('contribution.unpaidDue', { time: formatPayoutTime(group.nextPayout.dueAt) })
              }
            />
          </span>
        </p>
      )}
      {group.nextPayout !== null && (
        <p className="mt-3 text-sm text-muted">
          {t('group.payout', { time: formatPayoutTime(group.nextPayout.dueAt) })}
        </p>
      )}
    </Link>
  )
}

function Clock({ tAt }: { tAt: number | undefined }) {
  const { t } = useTranslation()
  const now = useNow()
  return (
    <Card>
      <h2 className="text-lg font-bold">{t('dashboard.clock')}</h2>
      <p className="mt-1 text-lg">{now === null ? t('app.loading') : formatDateTime(now, true)}</p>
      {tAt !== undefined && <p className="mt-1 text-sm">{t('dashboard.nextT', { time: formatDateTime(tAt) })}</p>}
    </Card>
  )
}
