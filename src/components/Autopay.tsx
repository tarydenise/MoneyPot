import { useMutation } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { errorKey } from '../lib/errors'
import InfoTip from './InfoTip'

type GroupPage = NonNullable<FunctionReturnType<typeof api.groups.page>>
type Source = 'wallet' | 'card' | 'walletThenCard'
type SavedCard = GroupPage['savedCards'][number]

const SOURCES: Source[] = ['wallet', 'card', 'walletThenCard']
const CONFIRMATION_MS = 8_000

/** "Visa •••• 0077" */
export function cardName({ brand, last4 }: { brand: string; last4: string }) {
  return `${brand.charAt(0).toUpperCase()}${brand.slice(1)} •••• ${last4}`
}

/**
 * SR1 (Autopay) in My contributions: on or off, and the source. Each change
 * saves at once. Card sources need a saved card; with more than one, the
 * member picks it.
 */
export default function Autopay({ group }: { group: GroupPage }) {
  const { t } = useTranslation()
  const setAutopay = useMutation(api.autopay.set)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<string | null>(null)
  const name = useId()
  const { myAutopay, savedCards } = group
  const card = savedCards.find((c) => c.id === myAutopay.cardId) ?? savedCards.at(-1)
  const usesCard = myAutopay.source === 'card' || myAutopay.source === 'walletThenCard'

  useEffect(() => {
    if (confirmation === null) return
    const timer = setTimeout(() => setConfirmation(null), CONFIRMATION_MS)
    return () => clearTimeout(timer)
  }, [confirmation])

  const describe = (source: Source, chosen: SavedCard | undefined) =>
    source === 'wallet' || chosen === undefined
      ? t(`autopay.sources.${source}`)
      : t('autopay.withCard', { source: t(`autopay.sources.${source}`), card: cardName(chosen) })

  async function save(on: boolean, source?: Source, cardId?: Id<'savedCards'>) {
    setBusy(true)
    setError(null)
    try {
      await setAutopay({ groupId: group.id, on, source, cardId })
      const chosenSource = source ?? myAutopay.source ?? 'wallet'
      const chosenCard = savedCards.find((c) => c.id === cardId) ?? card
      setConfirmation(on ? t('autopay.savedOn', { source: describe(chosenSource, chosenCard) }) : t('autopay.savedOff'))
    } catch (err) {
      setError(errorKey(err))
    } finally {
      setBusy(false)
    }
  }

  const subtitle = myAutopay.on && myAutopay.source !== null ? describe(myAutopay.source, card) : t('autopay.off')

  return (
    <div className="mt-4 border-t-2 border-aqua pt-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p id={`${name}-label`} className="font-bold">
            {t('autopay.title')}
          </p>
          <p className="text-sm break-words text-muted">{subtitle}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={myAutopay.on}
          aria-labelledby={`${name}-label`}
          disabled={busy}
          onClick={() => void save(!myAutopay.on)}
          className={`relative h-8 w-14 shrink-0 rounded-full border-2 transition disabled:opacity-50 ${
            myAutopay.on ? 'border-teal-tag bg-teal-tag' : 'border-outline bg-white'
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute top-0.5 size-6 rounded-full shadow transition-all ${
              myAutopay.on ? 'left-6.5 bg-white' : 'left-0.5 bg-outline'
            }`}
          />
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">{t('autopay.about')}</p>

      {myAutopay.on && (
        <fieldset className="mt-3 flex flex-col gap-2" disabled={busy}>
          <legend className="mb-2 text-sm font-semibold">{t('autopay.payFrom')}</legend>
          {SOURCES.map((source) => {
            const needsCard = source !== 'wallet'
            const disabled = needsCard && savedCards.length === 0
            return (
              <div key={source} className="flex items-center gap-2">
                {disabled && <InfoTip label={t('autopay.noCardAbout')} text={t('autopay.noCardTip')} />}
                <Choice
                  name={`${name}-source`}
                  checked={myAutopay.source === source}
                  disabled={disabled}
                  label={t(`autopay.sources.${source}`)}
                  note={needsCard && card !== undefined && savedCards.length === 1 ? cardName(card) : undefined}
                  onChange={() => void save(true, source, needsCard ? card?.id : undefined)}
                />
              </div>
            )
          })}
          {usesCard && savedCards.length > 1 && (
            <div className="mt-2 flex flex-col gap-2">
              <p className="text-sm font-semibold">{t('autopay.whichCard')}</p>
              {savedCards.map((c) => (
                <Choice
                  key={c.id}
                  name={`${name}-card`}
                  checked={card?.id === c.id}
                  disabled={false}
                  label={cardName(c)}
                  onChange={() => void save(true, myAutopay.source ?? undefined, c.id)}
                />
              ))}
            </div>
          )}
        </fieldset>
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
    </div>
  )
}

type ChoiceProps = {
  name: string
  checked: boolean
  disabled: boolean
  onChange: () => void
  label: string
  note?: string
}

function Choice({ name, checked, disabled, onChange, label, note }: ChoiceProps) {
  return (
    <label
      className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl border-2 px-4 py-2.5 ${
        checked ? 'border-teal-dark bg-selected' : 'border-outline bg-white'
      } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="size-4 shrink-0 accent-teal-dark"
      />
      <span className="min-w-0">
        <span className="block font-semibold break-words">{label}</span>
        {note !== undefined && <span className="block text-sm">{note}</span>}
      </span>
    </label>
  )
}
