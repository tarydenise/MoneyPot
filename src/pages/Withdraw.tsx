import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import BackLink from '../components/BackLink'
import Button from '../components/Button'
import Card from '../components/Card'
import FrozenBanner from '../components/FrozenBanner'
import { AlertIcon, BankIcon, CheckIcon, LockIcon } from '../components/Icons'
import { errorKey } from '../lib/errors'
import { formatMoney, formatPayoutTime } from '../lib/format'

const SLOW_MS = 10_000

/** Dollars and cents typed by the user, as whole cents; null when it isn't an amount. */
function toCents(text: string): number | null {
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(text.trim())
  if (match === null || (match[1] === '' && (match[2] ?? '') === '')) return null
  return Number(match[1] || '0') * 100 + Number((match[2] ?? '').padEnd(2, '0'))
}

/** MH6 (Withdrawals): from the wallet to the linked test bank account. */
export default function Withdraw() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const me = useQuery(api.users.me)
  const withdraw = useMutation(api.withdrawals.withdraw)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [transferId, setTransferId] = useState<Id<'transfers'> | null>(null)
  const [slow, setSlow] = useState(false)
  const withdrawal = useQuery(api.withdrawals.status, transferId === null ? 'skip' : { transferId })
  const inputId = useId()

  // Refused: the money is back in the wallet, and the amount stays filled in.
  useEffect(() => {
    if (withdrawal?.status !== 'refused') return
    setTransferId(null)
    setBusy(false)
    setSlow(false)
    setError(t('withdraw.refused'))
  }, [withdrawal?.status, t])

  useEffect(() => {
    if (transferId === null) return
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [transferId])

  if (!me) return <p>{t('app.loading')}</p>
  const balance = formatMoney(me.walletCents)
  const cents = toCents(text)
  // While sending, and on the receipt, the wallet is already lowered by this
  // withdrawal, so the amount isn't checked against it again.
  const sending = busy || transferId !== null
  // Shown as soon as the amount is above the balance; the rest on pressing Withdraw.
  const overBalance = !sending && cents !== null && cents > me.walletCents
  const inputError = overBalance ? t('withdraw.upTo', { amount: balance }) : error

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (cents === null || cents < 1) {
      setError(t('withdraw.range', { amount: balance }))
      return
    }
    if (overBalance) return
    setBusy(true)
    setError(null)
    try {
      setTransferId(await withdraw({ amountCents: cents }))
    } catch (err) {
      const key = errorKey(err)
      setError(key === 'errors.withdrawalOverBalance' ? t('withdraw.upTo', { amount: balance }) : t(key))
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <BackLink label={t('nav.dashboard')} to="/dashboard" />
      <h1 className="text-3xl font-bold">{t('withdraw.title')}</h1>
      {me.isFrozen && <FrozenBanner />}

      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Card className={inputError !== null ? 'border-error/50 bg-error-soft' : ''}>
          <label htmlFor={inputId} className="text-sm font-semibold tracking-widest text-muted uppercase">
            {t('withdraw.amount')}
          </label>
          <div
            className={`mt-2 flex items-baseline gap-1 border-b-2 pb-1 ${inputError !== null ? 'border-error text-error' : 'border-teal-dark'}`}
          >
            <span className="font-display text-2xl font-bold">$</span>
            <input
              id={inputId}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={text}
              disabled={me.isFrozen || sending}
              onChange={(e) => {
                setText(e.target.value)
                setError(null)
              }}
              aria-invalid={inputError !== null}
              aria-describedby={`${inputId}-note`}
              className="w-full min-w-0 bg-transparent font-display text-4xl font-bold outline-none placeholder:text-muted/50 disabled:cursor-not-allowed sm:text-5xl"
            />
          </div>
          {inputError !== null ? (
            <p id={`${inputId}-note`} role="alert" className="mt-2 flex items-start gap-2 font-semibold text-error">
              <AlertIcon className="mt-0.5 size-5 shrink-0" />
              {inputError}
            </p>
          ) : (
            <p id={`${inputId}-note`} className="mt-2 text-sm text-muted">
              {t('withdraw.limit', { balance })}
            </p>
          )}
        </Card>

        <Card>
          <h2 className="font-sans text-sm font-semibold tracking-widest text-muted uppercase">{t('withdraw.to')}</h2>
          <div className="mt-3 flex items-center gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-aqua">
              <BankIcon className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="font-semibold">{t('withdraw.bank')}</p>
              <p className="text-muted">{t('withdraw.bankDigits')}</p>
            </div>
          </div>
        </Card>

        <Button
          type="submit"
          variant={me.isFrozen ? 'locked' : 'main'}
          disabled={me.isFrozen || sending}
          className="w-full py-3 text-lg"
        >
          {me.isFrozen && <LockIcon className="size-5" />}
          {sending
            ? t('withdraw.sending')
            : cents !== null && cents > 0 && !overBalance
              ? t('withdraw.button', { amount: formatMoney(cents) })
              : t('withdraw.buttonEmpty')}
        </Button>
        {me.isFrozen && <p className="text-center text-sm text-error">{t('frozen.unavailable')}</p>}
        {slow && withdrawal?.status === 'pending' && (
          <p role="status" className="text-center text-muted">
            {t('withdraw.slow')}
          </p>
        )}
      </form>

      {withdrawal?.status === 'complete' && <Receipt withdrawal={withdrawal} onDone={() => void navigate('/dashboard')} />}
    </div>
  )
}

type Withdrawal = NonNullable<FunctionReturnType<typeof api.withdrawals.status>>

function Receipt({ withdrawal, onDone }: { withdrawal: Withdrawal; onDone: () => void }) {
  const { t } = useTranslation()
  const titleId = useId()
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDone()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onDone])

  const rows: [string, string, string?][] = [
    [t('withdraw.receiptTo'), `${t('withdraw.bank')} ${t('withdraw.bankDigits')}`],
    [t('withdraw.confirmationId'), withdrawal.confirmationId ?? '', 'font-mono font-normal break-all'],
    [t('withdraw.date'), formatPayoutTime(withdrawal.at)],
    [t('withdraw.newBalance'), formatMoney(withdrawal.walletAfterCents)],
  ]
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-teal-dark/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-full w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 text-center"
      >
        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-paid-soft text-paid">
          <CheckIcon className="size-8" />
        </span>
        <h2 id={titleId} className="mt-4 text-2xl font-bold">
          {t('withdraw.complete')}
        </h2>
        <p className="mt-2 font-display text-4xl font-bold">{formatMoney(withdrawal.amountCents)}</p>
        <dl className="mt-5 divide-y divide-aqua text-left">
          {rows.map(([label, value, style]) => (
            <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
              <dt className="text-muted">{label}</dt>
              <dd className={`min-w-0 text-right font-semibold ${style ?? ''}`}>{value}</dd>
            </div>
          ))}
        </dl>
        <Button variant="small" className="mt-5 w-full py-3" onClick={onDone} autoFocus>
          {t('withdraw.done')}
        </Button>
      </div>
    </div>
  )
}
