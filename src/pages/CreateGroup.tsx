import { useAction, useMutation, useQuery } from 'convex/react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import {
  CANCEL_AFTER_DAYS,
  MEMBERS_MAX,
  MEMBERS_MIN,
  contributionIsValid,
  memberCountIsValid,
  nameIsValid,
} from '../../convex/lib/groupRules'
import BackLink from '../components/BackLink'
import Button from '../components/Button'
import Field from '../components/Field'
import FrozenBanner from '../components/FrozenBanner'
import PayPanel from '../components/PayPanel'
import { formatDollars, formatMoney } from '../lib/format'

const FREQUENCIES = ['weekly', 'biweekly', 'monthly'] as const

export default function CreateGroup() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useQuery(api.users.me)
  const createWithWallet = useMutation(api.groups.createWithWallet)
  const openCreate = useAction(api.paymentsActions.openCreate)
  const [name, setName] = useState('')
  const [dollars, setDollars] = useState('')
  const [frequency, setFrequency] = useState<(typeof FREQUENCIES)[number]>('weekly')
  const [members, setMembers] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [paying, setPaying] = useState(false)

  const contributionCents = Number(dollars) * 100
  const memberCount = Number(members)
  const nameOk = nameIsValid(name)
  const contributionOk = contributionIsValid(contributionCents)
  const membersOk = memberCountIsValid(memberCount, frequency)
  const limits = { min: MEMBERS_MIN, max: MEMBERS_MAX[frequency] }
  const details = { name: name.trim(), contributionCents, frequency, memberCount }
  // A field shows its error once it's filled in wrongly, or on submit.
  const showError = (value: string, ok: boolean) => !ok && (submitted || value !== '')

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    if (nameOk && contributionOk && membersOk) setPaying(true)
  }

  function openGroup(groupId: Id<'groups'>) {
    void navigate(`/groups/${groupId}`, { replace: true, state: { notice: 'group.created' } })
  }

  if (paying) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink label={t('createGroup.title')} onClick={() => setPaying(false)} />
        <PayPanel
          title={t('pay.depositTitle')}
          groupName={details.name}
          amountCents={contributionCents}
          payFromWallet={async () => openGroup(await createWithWallet({ details }))}
          openCardPayment={() => openCreate({ details })}
          onRecorded={openGroup}
          toWalletReason={t(me?.isFrozen ? 'pay.toWalletFrozen' : 'pay.toWalletCreate')}
        />
      </div>
    )
  }

  if (!me) return <p>{t('app.loading')}</p>
  if (me.isFrozen) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink label={t('nav.dashboard')} to="/dashboard" />
        <h1 className="text-3xl font-bold">{t('createGroup.title')}</h1>
        <FrozenBanner />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink label={t('nav.dashboard')} to="/dashboard" />
      <h1 className="text-3xl font-bold">{t('createGroup.title')}</h1>
      <form onSubmit={onSubmit} noValidate className="grid items-start gap-6 lg:grid-cols-[1.75fr_1fr]">
        <div className="flex min-w-0 flex-col gap-5 rounded-3xl border-2 border-outline bg-white p-5 sm:p-7">
          <Field
            id="group-name"
            label={t('createGroup.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            error={showError(name, nameOk) ? t('errors.groupNameInvalid') : undefined}
          />
          <Field
            id="contribution"
            label={t('createGroup.contribution')}
            prefix="$"
            inputMode="numeric"
            value={dollars}
            onChange={(e) => setDollars(e.target.value)}
            autoComplete="off"
            hint={t('createGroup.contributionHint')}
            error={showError(dollars, contributionOk) ? t('errors.contributionInvalid') : undefined}
          />
          <fieldset>
            <legend className="mb-1 font-semibold">{t('createGroup.frequency')}</legend>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {FREQUENCIES.map((option) => (
                <label
                  key={option}
                  className={`cursor-pointer rounded-lg border-2 px-1 py-2.5 text-center font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-teal-dark ${
                    frequency === option ? 'border-teal-dark bg-selected' : 'border-outline bg-white text-muted'
                  }`}
                >
                  <input
                    type="radio"
                    name="frequency"
                    className="sr-only"
                    checked={frequency === option}
                    onChange={() => setFrequency(option)}
                  />
                  {t(`frequency.${option}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <Field
            id="member-count"
            label={t('createGroup.memberCount')}
            inputMode="numeric"
            value={members}
            onChange={(e) => setMembers(e.target.value)}
            autoComplete="off"
            hint={t(`createGroup.membersHint.${frequency}`, limits)}
            error={showError(members, membersOk) ? t(`createGroup.membersError.${frequency}`, limits) : undefined}
          />
        </div>

        <div className="min-w-0 overflow-hidden rounded-3xl border-2 border-outline bg-white">
          <div className="panel-teal p-6 text-white">
            <p className="text-sm font-semibold tracking-widest text-outline uppercase">{t('createGroup.fullPot')}</p>
            <p className="font-display text-4xl font-bold break-words text-gold">
              {contributionOk && membersOk ? formatMoney(contributionCents * memberCount) : '—'}
            </p>
            {contributionOk && membersOk && (
              <p className="mt-1 text-white/80">
                {t('createGroup.fullPotSum', { amount: formatDollars(contributionCents), members: memberCount })}
              </p>
            )}
          </div>
          <div className="p-6">
            <dl className="divide-y divide-aqua">
              <Row label={t('createGroup.deposit')} value={contributionOk ? formatMoney(contributionCents) : '—'} />
              <Row label={t('createGroup.rounds')} value={membersOk ? String(memberCount) : '—'} />
              <Row label={t('createGroup.payoutDays')} value={t(`frequency.${frequency}`)} />
            </dl>
            <p className="my-4 text-sm text-muted">{t('createGroup.note', { days: CANCEL_AFTER_DAYS })}</p>
            <Button type="submit" variant="main" className="w-full">
              {t('createGroup.submit')}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-3">
      <dt>{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  )
}
