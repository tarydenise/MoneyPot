import { useMutation } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import { errorKey } from '../lib/errors'
import { formatPayoutTime } from '../lib/format'
import Avatar from './Avatar'
import Button from './Button'
import Card from './Card'
import Changing from './Changing'
import ConfirmDialog from './ConfirmDialog'

type GroupPage = NonNullable<FunctionReturnType<typeof api.groups.page>>
type Request = NonNullable<GroupPage['payoutRequest']>

const REASON_MAX = 200
const CONFIRMATION_MS = 8_000

const STATE_STYLES = {
  open: 'bg-aqua text-teal-tag',
  approved: 'bg-paid-soft text-paid',
  notApproved: 'bg-chip text-chip-text',
}

/**
 * SR2 (Payout Requests) on the group page: the request with its vote totals
 * (never who voted), voting, cancel, and the request form.
 */
export default function PayoutRequest({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const [confirmation, setConfirmation] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { payoutRequest: request, canRequest } = group

  useEffect(() => {
    if (confirmation === null) return
    const timer = setTimeout(() => setConfirmation(null), CONFIRMATION_MS)
    return () => clearTimeout(timer)
  }, [confirmation])

  if (request === null && canRequest === null) return null

  async function act(run: () => Promise<unknown>, done: string) {
    setError(null)
    try {
      await run()
      setConfirmation(done)
      return true
    } catch (err) {
      setError(errorKey(err))
      return false
    }
  }

  // An Open request, or the form when there isn't one. A decided request from
  // the last payout shows until a new request opens.
  const showForm = request?.state !== 'open' && canRequest !== null
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{t('payoutRequest.title')}</h2>
        {request !== null && (
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${STATE_STYLES[request.state]}`}>
            <Changing value={t(`payoutRequest.states.${request.state}`)} />
          </span>
        )}
      </div>
      {request !== null && <RequestDetails request={request} act={act} />}
      {showForm && (
        <div className={request !== null ? 'mt-4 border-t-2 border-aqua pt-4' : 'mt-2'}>
          <RequestForm group={group} canRequest={canRequest} act={act} />
        </div>
      )}
      {confirmation !== null && (
        <p role="status" className="mt-3 font-semibold">
          {confirmation}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-3 font-semibold text-error">
          {t(error)}
        </p>
      )}
    </Card>
  )
}

type Act = (run: () => Promise<unknown>, done: string) => Promise<boolean>

function RequestDetails({ request, act }: { request: Request; act: Act }) {
  const { t } = useTranslation()
  const vote = useMutation(api.payoutRequests.vote)
  const cancel = useMutation(api.payoutRequests.cancel)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const open = request.state === 'open'

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    await act(action, done)
    setBusy(false)
  }

  return (
    <>
      <div className="mt-3 flex items-start gap-3">
        <Avatar name={request.requesterName} className="size-11 shrink-0" />
        <div className="min-w-0">
          <p className="font-semibold break-words">{request.requesterName}</p>
          <p className="break-words">{t('payoutRequest.reason', { reason: request.reason })}</p>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3">
        {(['yes', 'no'] as const).map((side) => (
          <div key={side} className="flex flex-col-reverse rounded-2xl bg-aqua/50 px-3 py-3 text-center">
            <dt className="text-muted">{t(`payoutRequest.${side}`)}</dt>
            <dd className="font-display text-3xl font-bold">{request[side]}</dd>
          </div>
        ))}
      </dl>
      {open && !request.isMine && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {(['yes', 'no'] as const).map((side) => {
            const selected = request.myVote === side
            return (
              <button
                key={side}
                type="button"
                aria-pressed={selected}
                disabled={busy}
                onClick={() =>
                  void run(
                    () => vote({ requestId: request.id, vote: side }),
                    t('payoutRequest.voted', { vote: t(`payoutRequest.${side}`) }),
                  )
                }
                className={`rounded-full border-2 px-3 py-2 font-semibold transition disabled:opacity-50 ${
                  selected ? 'border-selected bg-selected text-teal-dark' : 'border-outline bg-white text-teal-dark'
                }`}
              >
                {t(side === 'yes' ? 'payoutRequest.voteYes' : 'payoutRequest.voteNo')}
              </button>
            )
          })}
        </div>
      )}
      {open && request.isMine && (
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-muted">{t('payoutRequest.ownRequest')}</p>
          <Button disabled={busy} onClick={() => setConfirming(true)}>
            {t('payoutRequest.cancel')}
          </Button>
        </div>
      )}
      <p className="mt-3 text-center text-sm text-muted">
        {t(open ? 'payoutRequest.closes' : 'payoutRequest.closed', { time: formatPayoutTime(request.closesAt) })}
      </p>
      {confirming && (
        <ConfirmDialog
          title={t('payoutRequest.cancelTitle')}
          confirmLabel={t('payoutRequest.cancelConfirm')}
          dismissLabel={t('payoutRequest.cancelKeep')}
          onDismiss={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            void run(() => cancel({ requestId: request.id }), t('payoutRequest.cancelled'))
          }}
        >
          {t('payoutRequest.cancelBody', { time: formatPayoutTime(request.closesAt) })}
        </ConfirmDialog>
      )}
    </>
  )
}

function RequestForm({
  group,
  canRequest,
  act,
}: {
  group: GroupPage
  canRequest: NonNullable<GroupPage['canRequest']>
  act: Act
}) {
  const { t } = useTranslation()
  const create = useMutation(api.payoutRequests.create)
  const [writing, setWriting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const id = useId()
  const cutoff = formatPayoutTime(canRequest.cutoffAt)

  if (canRequest.blocked !== null) {
    return <p className="text-muted">{t(`payoutRequest.blocked.${canRequest.blocked}`, { time: cutoff })}</p>
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    const sent = await act(() => create({ groupId: group.id, reason }), t('payoutRequest.sent'))
    setBusy(false)
    if (sent) {
      setReason('')
      setWriting(false)
    }
  }

  if (!writing) {
    return (
      <div className="flex flex-col gap-3">
        {group.payoutRequest === null && <p className="text-muted">{t('payoutRequest.none')}</p>}
        <p className="text-sm text-muted">{t('payoutRequest.about')}</p>
        <Button variant="main" onClick={() => setWriting(true)}>
          {t('payoutRequest.request')}
        </Button>
        <p className="text-sm text-muted">{t('payoutRequest.cutoff', { time: cutoff })}</p>
      </div>
    )
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => void submit(e)}>
      <label htmlFor={id} className="font-semibold">
        {t('payoutRequest.reasonLabel')}
      </label>
      <textarea
        id={id}
        value={reason}
        maxLength={REASON_MAX}
        rows={3}
        onChange={(e) => setReason(e.target.value)}
        className="w-full rounded-2xl border-2 border-outline bg-white px-4 py-2.5"
      />
      <p className="text-right text-sm text-muted">
        {t('payoutRequest.reasonCount', { count: reason.length, max: REASON_MAX })}
      </p>
      <p className="text-sm text-muted">{t('payoutRequest.cutoff', { time: cutoff })}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="main" disabled={busy}>
          {t('payoutRequest.send')}
        </Button>
        <Button type="button" disabled={busy} onClick={() => setWriting(false)}>
          {t('payoutRequest.close')}
        </Button>
      </div>
    </form>
  )
}
