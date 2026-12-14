import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { api } from '../../convex/_generated/api'
import { GROUP_LIMIT } from '../../convex/lib/groupRules'
import Avatar from '../components/Avatar'
import Button from '../components/Button'
import Card from '../components/Card'
import ChangingMoney from '../components/ChangingMoney'
import DemoMenu from '../components/DemoMenu'
import { PotOutline } from '../components/Icons'
import { OrganizerTag, StatusChip } from '../components/Tags'
import { formatDateTime, formatDay, formatDollars, formatPayoutTime } from '../lib/format'

export default function Dashboard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useQuery(api.users.me)
  const mine = useQuery(api.groups.listMine)
  if (!me || mine === undefined) return <p>{t('app.loading')}</p>
  const atLimit = mine.openCount >= GROUP_LIMIT

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-3xl font-bold break-words">{t('dashboard.greeting', { name: me.name })}</h1>

      <section className="panel-teal relative overflow-hidden rounded-3xl p-6 text-white sm:p-8">
        <PotOutline className="absolute -top-4 -right-6 h-56 text-white/10" />
        <div className="relative">
          <h2 className="font-sans text-sm font-semibold tracking-widest text-outline uppercase">{t('dashboard.wallet')}</h2>
          <p className="mt-2 font-display text-4xl font-bold sm:text-5xl">
            <ChangingMoney cents={me.walletCents} />
          </p>
        </div>
      </section>

      <Card className="w-full max-w-md">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{t('dashboard.createGroup')}</h2>
          <Button variant="small" disabled={atLimit} onClick={() => void navigate('/groups/new')}>
            {t('dashboard.create')}
          </Button>
        </div>
        {atLimit && <p className="mt-2 text-sm">{t('errors.groupLimit')}</p>}
      </Card>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">{t('dashboard.myGroups')}</h2>
          <span className="text-muted">{t('dashboard.openGroups', { open: mine.openCount, limit: GROUP_LIMIT })}</span>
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

      <Clock offsetMs={me.clock.offsetMs} tAt={me.clock.tAt} />
      {me.isAdmin && <DemoMenu />}
    </div>
  )
}

type GroupSummary = FunctionReturnType<typeof api.groups.listMine>['groups'][number]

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
        {group.status === 'joining' && ` · ${t('group.membersJoined', { joined: group.joinedCount, total: group.memberCount })}`}
        {group.nextPayout !== null && ` · ${t('group.round', { round: group.nextPayout.round, total: group.memberCount })}`}
      </p>
      {group.status === 'joining' && (
        <>
          <p className="mt-3 rounded-xl bg-chip px-4 py-2.5 font-semibold text-chip-text">{t('group.waiting')}</p>
          <p className="mt-3 text-sm text-muted">{t('group.cancels', { date: formatDay(group.cancelsAt) })}</p>
        </>
      )}
      {group.nextPayout !== null && (
        <p className="mt-3 text-sm text-muted">{t('group.payout', { time: formatPayoutTime(group.nextPayout.dueAt) })}</p>
      )}
    </Link>
  )
}

// MoneyPot time for display only: the device clock plus the demo offset.
function Clock({ offsetMs, tAt }: { offsetMs: number; tAt: number | undefined }) {
  const { t } = useTranslation()
  const [deviceNow, setDeviceNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setDeviceNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <Card>
      <h2 className="text-lg font-bold">{t('dashboard.clock')}</h2>
      <p className="mt-1 text-lg">{formatDateTime(deviceNow + offsetMs, true)}</p>
      {tAt !== undefined && <p className="mt-1 text-sm">{t('dashboard.nextT', { time: formatDateTime(tAt) })}</p>}
    </Card>
  )
}
