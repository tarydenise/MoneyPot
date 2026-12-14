import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import type { Stripe } from '@stripe/stripe-js'
import { useQuery } from 'convex/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { errorKey } from '../lib/errors'
import { formatMoney } from '../lib/format'
import { getStripe } from '../lib/stripe'
import Button from './Button'
import Card from './Card'

type OpenedPayment = {
  cardPaymentId: Id<'cardPayments'>
  clientSecret?: string
  customerSessionClientSecret?: string
}

type Props = {
  title: string
  groupName: string
  /** A line under the group's name, such as when the payment is due. */
  note?: string
  amountCents: number
  /** Pays from the wallet, then leaves this screen. */
  payFromWallet: () => Promise<void>
  openCardPayment: () => Promise<OpenedPayment>
  /** Called once the card payment is recorded in the group. */
  onRecorded: (groupId: Id<'groups'>) => void
  /** Why a security deposit went to the wallet instead. Contributions never do. */
  toWalletReason?: string
}

const SLOW_MS = 15_000

/** Pay by wallet or card. */
export default function PayPanel(props: Props) {
  const { title, groupName, note, amountCents, payFromWallet, openCardPayment } = props
  const { t } = useTranslation()
  const me = useQuery(api.users.me)
  const [choice, setChoice] = useState<'wallet' | 'card' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [opened, setOpened] = useState<(OpenedPayment & { stripe: Stripe | null }) | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const opening = useRef(false)

  if (!me) return <p>{t('app.loading')}</p>
  const walletCovers = me.walletCents >= amountCents

  async function chooseCard() {
    setChoice('card')
    setError(null)
    if (opened !== null || opening.current) return
    opening.current = true
    try {
      // Stripe.js loads first, so no payment opens that can't be shown.
      const stripe = await getStripe()
      setOpened({ ...(await openCardPayment()), stripe })
    } catch (err) {
      console.error(err)
      setError(t(errorKey(err, 'errors.paymentFailed')))
      setChoice(null)
    } finally {
      opening.current = false
    }
  }

  async function payWallet() {
    setBusy(true)
    setError(null)
    try {
      await payFromWallet()
    } catch (err) {
      setError(t(errorKey(err)))
      setBusy(false)
    }
  }

  // With no client secret, the payment had already succeeded when it was opened.
  if (opened !== null && (confirmed || opened.clientSecret === undefined)) {
    return <Recording {...props} cardPaymentId={opened.cardPaymentId} />
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="mt-2 font-display text-4xl font-bold">{formatMoney(amountCents)}</p>
        <p className="mt-2 break-words text-muted">{groupName}</p>
        {note !== undefined && <p className="text-muted">{note}</p>}
      </div>

      <Choice
        checked={choice === 'wallet'}
        disabled={!walletCovers || busy}
        onChange={() => setChoice('wallet')}
        label={t('pay.wallet')}
        note={t(walletCovers ? 'pay.balance' : 'pay.balanceLow', { amount: formatMoney(me.walletCents) })}
      />
      <Choice checked={choice === 'card'} disabled={busy} onChange={() => void chooseCard()} label={t('pay.card')} />

      {choice === 'card' && opened === null && <p role="status">{t('pay.opening')}</p>}
      {opened !== null && (
        // Stays in place when Wallet is picked, so a typed card isn't lost.
        <div hidden={choice !== 'card'}>
          <Elements
            stripe={opened.stripe}
            options={{
              clientSecret: opened.clientSecret,
              customerSessionClientSecret: opened.customerSessionClientSecret,
              locale: 'en',
              appearance: {
                variables: { colorPrimary: '#0e3b43', colorText: '#0e3b43', colorDanger: '#c92a2a', borderRadius: '8px' },
              },
            }}
          >
            <CardForm amountCents={amountCents} onConfirmed={() => setConfirmed(true)} onBusy={setBusy} />
          </Elements>
        </div>
      )}

      {error !== null && (
        <p role="alert" className="font-semibold text-error">
          {error}
        </p>
      )}
      {choice === 'wallet' && (
        <Button variant="main" disabled={busy || !walletCovers} onClick={() => void payWallet()}>
          {busy ? t('pay.paying') : t('pay.button', { amount: formatMoney(amountCents) })}
        </Button>
      )}
    </div>
  )
}

type ChoiceProps = { checked: boolean; disabled: boolean; onChange: () => void; label: string; note?: string }

function Choice({ checked, disabled, onChange, label, note }: ChoiceProps) {
  return (
    <label
      className={`flex items-center gap-4 rounded-2xl border-2 px-5 py-4 ${
        checked ? 'border-teal-dark bg-selected' : 'border-outline bg-white'
      } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
    >
      <input
        type="radio"
        name="pay-with"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="size-5 shrink-0 accent-teal-dark"
      />
      <span>
        <span className="block text-lg font-semibold">{label}</span>
        {note !== undefined && <span className="block text-sm">{note}</span>}
      </span>
    </label>
  )
}

type CardFormProps = { amountCents: number; onConfirmed: () => void; onBusy: (busy: boolean) => void }

/** Stripe's own card form. The card number never reaches MoneyPot. */
function CardForm({ amountCents, onConfirmed, onBusy }: CardFormProps) {
  const { t } = useTranslation()
  const stripe = useStripe()
  const elements = useElements()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (stripe === null || elements === null) return
    setBusy(true)
    onBusy(true)
    setError(null)
    const result = await stripe.confirmPayment({ elements, redirect: 'if_required' })
    setBusy(false)
    onBusy(false)
    // The payment may have been finished or closed elsewhere, for example when
    // the group started. The recording screen then shows what happened.
    const status = result.error ? result.error.payment_intent?.status : 'succeeded'
    if (status === 'succeeded' || status === 'canceled') onConfirmed()
    // A declined card leaves the payment open, so another card can be tried.
    else setError(result.error?.message ?? t('pay.cardError'))
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="rounded-2xl border-2 border-teal-dark bg-white p-5">
        <PaymentElement
          options={{
            // Opens the card fields right away when there's no saved card.
            layout: { type: 'tabs', defaultCollapsed: false },
            // Cards only: these three can show even when only cards are allowed.
            wallets: { link: 'never', applePay: 'never', googlePay: 'never' },
          }}
          onReady={() => setReady(true)}
          onLoadError={() => setError(t('errors.paymentFailed'))}
        />
      </div>
      {error !== null && (
        <p role="alert" className="font-semibold text-error">
          {error}
        </p>
      )}
      <Button type="submit" variant="main" disabled={!ready || busy}>
        {busy ? t('pay.paying') : t('pay.button', { amount: formatMoney(amountCents) })}
      </Button>
    </form>
  )
}

type RecordingProps = Pick<Props, 'amountCents' | 'onRecorded' | 'toWalletReason'> & { cardPaymentId: Id<'cardPayments'> }

/** Stripe took the payment. This waits for the webhook to record it. */
function Recording({ cardPaymentId, amountCents, onRecorded, toWalletReason }: RecordingProps) {
  const { t } = useTranslation()
  const payment = useQuery(api.payments.status, { cardPaymentId })
  const [slow, setSlow] = useState(false)
  const toWallet = payment?.outcome === 'toWallet'
  const recordedIn = payment?.outcome !== undefined && !toWallet ? payment.groupId : undefined

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (recordedIn !== undefined) onRecorded(recordedIn)
    // Only when the payment is recorded, not when the parent re-renders.
  }, [recordedIn])

  const closed = payment === null || payment?.status === 'cancelled'
  let text = t(slow ? 'pay.slow' : 'pay.recording')
  if (toWallet && toWalletReason !== undefined) text = toWalletReason
  if (closed) text = t('pay.closed')
  return (
    <Card className="mx-auto w-full max-w-lg">
      <div role="status">
        {toWallet && (
          <h1 className="mb-2 text-2xl font-bold">{t('pay.toWalletTitle', { amount: formatMoney(amountCents) })}</h1>
        )}
        <p>{text}</p>
      </div>
      {(toWallet || closed || slow) && (
        <Link to="/dashboard" className="mt-4 inline-block rounded-full border-2 border-teal-dark bg-gold px-5 py-2 font-semibold">
          {t('pay.toDashboard')}
        </Link>
      )}
    </Card>
  )
}
