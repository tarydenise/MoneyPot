import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { CompassIcon, HelpIcon } from './Icons'
import Popover from './Popover'

/** The help (?) menu in the top bar. "Take the Tour" reopens SR3 (Onboarding Tour) on the dashboard. */
export default function HelpMenu() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  return (
    <div data-tour="help" className="shrink-0 rounded-full">
      <Popover
        open={open}
        onOpenChange={setOpen}
        label={t('nav.help')}
        buttonClassName="flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
        button={<HelpIcon className="size-5" />}
      >
        <button
          type="button"
          onClick={() => {
            setOpen(false)
            void navigate('/dashboard', { state: { tour: true } })
          }}
          className="flex w-full items-center gap-3 rounded-xl bg-unpaid-soft px-4 py-3 text-left font-semibold hover:brightness-95"
        >
          <CompassIcon className="size-5 shrink-0" />
          {t('nav.takeTour')}
        </button>
      </Popover>
    </div>
  )
}
