import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { api } from '../../convex/_generated/api'
import Avatar from '../components/Avatar'
import BackLink from '../components/BackLink'
import Button from '../components/Button'
import Card from '../components/Card'
import GoalCardPanel from '../components/GoalCardPanel'
import GoalEditor from '../components/GoalEditor'
import { GoalIcon, PotOutline } from '../components/Icons'
import Notice from '../components/Notice'
import OrganizerSettings from '../components/OrganizerSettings'
import PayoutBanner from '../components/PayoutBanner'
import PayoutRequest from '../components/PayoutRequest'
import { MyContributions, ThisRound } from '../components/RoundPanels'
import { OrganizerTag, StatusChip } from '../components/Tags'
import { formatDay, formatDollars, formatMoney, formatPayoutTime } from '../lib/format'

type GroupPage = NonNullable<FunctionReturnType<typeof api.groups.page>>

export default function Group() {
  const { t } = useTranslation()
  const { groupId = '' } = useParams()
  const group = useQuery(api.groups.page, { groupId })

  if (group === undefined) return <p>{t('app.loading')}</p>
  return (
    <div className="flex flex-col gap-4">
      <BackLink label={t('nav.dashboard')} to="/dashboard" />
      {group === null ? (
        <p>{t('group.notFound')}</p>
      ) : (
        <>
          <Notice />
          <Header group={group} />
          <PayoutBanner group={group} />
          <div className="grid items-start gap-5 lg:grid-cols-[1fr_1.35fr_1fr]">
            <div className="flex min-w-0 flex-col gap-5">
              {group.myDeposit !== null && <DepositIndicator deposit={group.myDeposit} />}
              <PayoutRequest group={group} />
              <Members group={group} />
            </div>
            {/* On a phone, the round and its Pay button come before the ledger. */}
            <div className="min-w-0 max-lg:order-last">
              <Records group={group} />
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              <ThisRound group={group} />
              <MyContributions group={group} />
              {group.goalCardOffered && <GoalCardPanel group={group} />}
              {group.inviteCode !== null && <InviteCode code={group.inviteCode} cancelsAt={group.cancelsAt} />}
              {group.isOrganizer && group.status === 'joining' && (
                <OrganizerSettings
                  groupId={group.id}
                  joined={group.members.length}
                  contributionCents={group.contributionCents}
                />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Header({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  return (
    <header className="panel-teal relative overflow-hidden rounded-3xl p-6 text-white sm:p-8">
      <PotOutline className="absolute -top-8 -right-10 h-64 text-white/10" />
      <div className="relative">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 text-3xl font-bold break-words sm:text-4xl">{group.name}</h1>
          <StatusChip status={group.status} onDark />
        </div>
        <dl
          className={`mt-6 grid grid-cols-2 gap-x-6 gap-y-4 ${
            group.nextPayout === null ? 'md:grid-cols-5' : 'md:grid-cols-[1fr_1fr_1fr_1.8fr]'
          }`}
        >
          <Fact label={t('group.fullPot')} wide>
            <span className="text-gold">{formatMoney(group.fullPotCents)}</span>
          </Fact>
          {group.nextPayout === null ? (
            <>
              <Fact label={t('group.contribution')}>{formatDollars(group.contributionCents)}</Fact>
              <Fact label={t('group.frequency')}>{t(`frequency.${group.frequency}`)}</Fact>
              <Fact label={t('group.members')}>
                {t('group.joinedOf', { joined: group.members.length, total: group.memberCount })}
              </Fact>
              <Fact label={t('group.deposit')}>{formatDollars(group.contributionCents)}</Fact>
            </>
          ) : (
            <>
              <Fact label={t('group.balance')}>
                {formatMoney(group.balanceCents)}
              </Fact>
              <Fact label={t('group.contribution')}>{formatDollars(group.contributionCents)}</Fact>
              <Fact label={t('group.nextPayout')} wide>
                {formatPayoutTime(group.nextPayout.dueAt)}
              </Fact>
            </>
          )}
        </dl>
      </div>
    </header>
  )
}

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? 'col-span-2 md:col-span-1' : ''}`}>
      <dt className="text-xs font-semibold tracking-wider text-outline uppercase">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-bold">{children}</dd>
    </div>
  )
}

// Green while held, orange once used, gray once the money is back.
const GRAY = { box: 'border-gray-300 bg-gray-50', dot: 'bg-gray-400', text: 'text-gray-600' }
const DEPOSIT_STYLES = {
  unused: { box: 'border-paid/50 bg-paid-soft', dot: 'bg-paid', text: 'text-paid' },
  used: { box: 'border-used/50 bg-used-soft', dot: 'bg-used', text: 'text-used' },
  refunded: GRAY,
  returned: GRAY,
}

/** The member's own security deposit. No one else sees it. */
function DepositIndicator({ deposit }: { deposit: NonNullable<GroupPage['myDeposit']> }) {
  const { t } = useTranslation()
  const style = DEPOSIT_STYLES[deposit.state]
  return (
    <section className={`flex items-center gap-3 rounded-3xl border-2 p-5 ${style.box}`}>
      <span aria-hidden="true" className={`size-3.5 shrink-0 rounded-full ${style.dot}`} />
      <div className="min-w-0 flex-1">
        <h2 className="font-sans font-semibold">{t('group.deposit')}</h2>
        <p className="text-sm text-muted">{t('group.depositNote', { amount: formatMoney(deposit.amountCents) })}</p>
      </div>
      <span className={`text-lg font-semibold ${style.text}`}>{t(`group.depositState.${deposit.state}`)}</span>
    </section>
  )
}

/** Each member's picture, name and goal (SR5). The caller can edit their own goal. */
function Members({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState<'saved' | 'removed' | null>(null)
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-bold">{t('group.members')}</h2>
        <span className="text-muted">{t('group.joinedOf', { joined: group.members.length, total: group.memberCount })}</span>
      </div>
      <ul className="mt-2 divide-y divide-aqua">
        {group.members.map((member) => (
          <li key={member.id} className="py-3">
            <div className="flex items-center gap-3">
              <Avatar name={member.name} className="size-11" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 font-semibold break-words">{member.name}</span>
                  {member.isOrganizer && <OrganizerTag />}
                </p>
                {member.goal === null ? (
                  <p className="text-muted/80">{t('goal.noGoal')}</p>
                ) : (
                  <p className="flex items-center gap-1.5">
                    <GoalIcon icon={member.goal.icon} className="size-4 shrink-0" />
                    <span className="min-w-0 break-words">{member.goal.title}</span>
                  </p>
                )}
              </div>
              {member.isMe && group.canEditGoal && !editing && (
                <button
                  type="button"
                  onClick={() => {
                    setSaved(null)
                    setEditing(true)
                  }}
                  className="shrink-0 self-start font-semibold text-teal-mid hover:underline"
                >
                  {t(member.goal === null ? 'goal.set' : 'goal.edit')}
                </button>
              )}
            </div>
            {member.isMe && editing && (
              <div className="mt-3">
                <GoalEditor
                  groupId={group.id}
                  goal={member.goal}
                  onDone={(result) => {
                    setEditing(false)
                    setSaved(result)
                  }}
                />
              </div>
            )}
            {member.isMe && saved !== null && (
              <p role="status" className="mt-2 text-sm font-semibold text-paid">
                {t(`goal.${saved}`)}
              </p>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** The group ledger, with the Group history tab next to it. */
function Records({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'ledger' | 'history'>('ledger')
  return (
    <Card>
      <div role="tablist" className="inline-flex max-w-full rounded-full bg-aqua p-1">
        {(['ledger', 'history'] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`tab-${name}`}
            aria-selected={tab === name}
            aria-controls="group-records"
            onClick={() => setTab(name)}
            className={`rounded-full px-3 py-2 font-semibold sm:px-4 ${tab === name ? 'bg-white shadow' : 'text-muted'}`}
          >
            {t(`group.${name}`)}
          </button>
        ))}
      </div>
      <div id="group-records" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        <ul className="mt-3 divide-y divide-aqua">
          {tab === 'ledger'
            ? group.ledger.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {entry.round === null
                        ? t(`money.${entry.kind}`)
                        : t(entry.autopay ? 'group.ledgerRoundAutopay' : 'group.ledgerRound', {
                            label: t(`money.${entry.kind}`),
                            round: entry.round,
                          })}
                    </p>
                    <p className="text-sm break-words text-muted">
                      {entry.toName === null ? entry.name : `${entry.name} → ${entry.toName}`} · {formatDay(entry.at)}
                    </p>
                  </div>
                  {/* A debt repayment goes between two wallets, so it has no sign: the group balance doesn't change. */}
                  <span className={`font-semibold whitespace-nowrap ${entry.paidOut || entry.toName !== null ? '' : 'text-paid'}`}>
                    {entry.toName === null && (entry.paidOut ? '−' : '+')}
                    {formatMoney(entry.amountCents)}
                  </span>
                </li>
              ))
            : group.history.map((event) => (
                <li key={event.id} className="flex items-baseline justify-between gap-3 py-3">
                  <p className="min-w-0 font-semibold break-words">{t(`history.${event.kind}`, { name: event.name })}</p>
                  <span className="text-sm whitespace-nowrap text-muted">{formatDay(event.at)}</span>
                </li>
              ))}
        </ul>
      </div>
    </Card>
  )
}

function InviteCode({ code, cancelsAt }: { code: string; cancelsAt: number }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  async function copy() {
    await navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2_000)
  }

  return (
    <Card>
      <h2 className="text-xl font-bold">{t('group.inviteCode')}</h2>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-teal-tag bg-aqua/40 px-4 py-3">
        <span className="font-mono text-2xl font-bold tracking-widest">{code}</span>
        <Button variant="small" onClick={() => void copy()}>
          <span aria-live="polite">{t(copied ? 'group.copied' : 'group.copy')}</span>
        </Button>
      </div>
      <p className="mt-2 text-muted">{t('group.share')}</p>
      <p className="mt-4 border-t border-aqua pt-4 font-semibold">{t('group.cancels', { date: formatDay(cancelsAt) })}</p>
    </Card>
  )
}
