import { useAction } from 'convex/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import { errorKey } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import Button from './Button'
import ConfirmDialog from './ConfirmDialog'
import Field from './Field'

const MIN = 1
const MAX = 1440

/** Ava's Demo menu. Advance Time and Payout Deadline come in build item 6. */
export default function DemoMenu() {
  const { t } = useTranslation()
  const resetDemo = useAction(api.demoActions.resetDemo)
  const [minutes, setMinutes] = useState('30')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const value = Number(minutes)
  const valid = Number.isInteger(value) && value >= MIN && value <= MAX

  async function runReset() {
    setConfirming(false)
    setBusy(true)
    setMessage(null)
    try {
      const { tAt } = await resetDemo({ minutes: value })
      setMessage({ ok: true, text: t('demo.resetDone', { time: formatDateTime(tAt) }) })
    } catch (err) {
      setMessage({ ok: false, text: t(errorKey(err)) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="demo-menu" className="rounded-2xl border-2 border-outline bg-white p-5">
      <h2 id="demo-menu" className="text-lg font-bold">
        {t('demo.menu')}
      </h2>
      <h3 className="mt-3 font-semibold">{t('demo.resetTitle')}</h3>
      <p className="mt-1 text-sm">{t('demo.resetHelp')}</p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:w-48">
          <Field
            id="reset-minutes"
            type="number"
            inputMode="numeric"
            min={MIN}
            max={MAX}
            step={1}
            label={t('demo.minutesLabel')}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </div>
        <Button variant="main" disabled={!valid || busy} onClick={() => setConfirming(true)}>
          {busy ? t('demo.resetting') : t('demo.resetButton')}
        </Button>
      </div>
      {!valid && <p className="mt-2 text-error">{t('errors.minutesInvalid')}</p>}
      {message !== null && (
        <p role="status" className={`mt-3 font-semibold ${message.ok ? 'text-teal-dark' : 'text-error'}`}>
          {message.text}
        </p>
      )}

      {confirming && (
        <ConfirmDialog
          title={t('demo.confirmTitle')}
          confirmLabel={t('demo.confirm')}
          dismissLabel={t('demo.cancel')}
          onConfirm={() => void runReset()}
          onDismiss={() => setConfirming(false)}
        >
          {t('demo.confirmBody', { count: value })}
        </ConfirmDialog>
      )}
    </section>
  )
}
