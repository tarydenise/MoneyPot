import { forwardRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { GoalIconName } from '../../convex/lib/goalRules'
import { GoalIcon, PotLogo, PotOutline, SparkleIcon } from './Icons'

// The faint pots and sparkles behind the card: [left %, top %, width as % of the card, turn in degrees].
const POTS = [
  [6, 3, 16, -12], [62, 4, 14, 10], [-4, 20, 15, 8], [80, 22, 17, -8], [20, 33, 13, 14], [74, 41, 14, -14],
  [-3, 55, 16, -6], [83, 60, 15, 12], [16, 74, 14, -10], [58, 78, 16, 8], [-2, 88, 15, 10], [80, 88, 14, -12],
] as const
const SPARKLES = [
  [28, 8, 5], [86, 12, 6], [9, 30, 5], [90, 33, 5], [33, 48, 4], [12, 66, 5], [88, 72, 6], [40, 90, 5], [70, 95, 4],
] as const
// [left %, top %, turn in degrees, gold or aqua]
const CONFETTI = [
  [11, 31, 24, true], [83, 34, -18, false], [16, 54, -30, false], [86, 58, 32, true], [72, 82, -22, false], [32, 86, 20, true],
] as const

type Props = { title: string; icon: GoalIconName }

/**
 * SR5: the goal card (Figure 16), 9:16. It shows only the fixed text, the goal's
 * title and its icon, so it can never carry a dollar amount. Every size is a
 * share of the card's width (cqw), so the downloaded image matches the screen.
 * Every text size is an inline style: the download keeps those as they are
 * (see lib/goalCardImage.ts).
 */
const GoalCardImage = forwardRef<HTMLDivElement, Props>(function GoalCardImage({ title, icon }, ref) {
  const { t } = useTranslation()
  const helpedMe = t('goalCard.helpedMe')
  const titleSize = [...title].length > 30 ? 7.5 : [...title].length > 18 ? 9 : 11
  return (
    <div
      ref={ref}
      className="@container relative aspect-[9/16] w-full overflow-hidden rounded-3xl text-white"
      style={{ background: 'radial-gradient(circle at 50% 52%, #1d6c76 0%, #0e3b43 55%, #08252b 100%)' }}
    >
      <div aria-hidden="true" className="absolute inset-0">
        <div
          className="absolute top-[52%] left-1/2 size-[220cqw] -translate-x-1/2 -translate-y-1/2"
          style={{
            background: 'repeating-conic-gradient(rgb(247 201 94 / 0.2) 0 7deg, transparent 7deg 18deg)',
            maskImage: 'radial-gradient(circle, black 6%, transparent 42%)',
            WebkitMaskImage: 'radial-gradient(circle, black 6%, transparent 42%)',
          }}
        />
        {POTS.map(([left, top, width, turn], i) => (
          <PotOutline
            key={i}
            className="absolute text-white/[0.07]"
            style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, transform: `rotate(${turn}deg)` }}
          />
        ))}
        {SPARKLES.map(([left, top, width], i) => (
          <SparkleIcon
            key={i}
            className="absolute text-gold/60"
            style={{ left: `${left}%`, top: `${top}%`, width: `${width}cqw`, height: `${width}cqw` }}
          />
        ))}
        {CONFETTI.map(([left, top, turn, gold], i) => (
          <span
            key={i}
            className={`absolute h-[4.5cqw] w-[1.8cqw] rounded-[0.6cqw] ${gold ? 'bg-gold/80' : 'bg-outline/70'}`}
            style={{ left: `${left}%`, top: `${top}%`, transform: `rotate(${turn}deg)` }}
          />
        ))}
      </div>

      <div className="relative flex h-full flex-col items-center px-[9cqw] pt-[13cqw] text-center">
        <p className="flex items-center gap-[2.5cqw] font-display font-bold" style={{ fontSize: '6.5cqw' }}>
          <PotLogo className="size-[11cqw]" />
          MoneyPot
        </p>
        <p
          className="mt-[12cqw] font-display leading-[1.3] font-semibold"
          style={{ fontSize: [...helpedMe].length > 40 ? '6.2cqw' : '7.6cqw' }}
        >
          {helpedMe}
        </p>
        <div className="gold-metal mt-[11cqw] shrink-0 rounded-full p-[1.6cqw] shadow-[0_0_10cqw_rgb(247_201_94/0.45)]">
          <div
            className="flex size-[36cqw] items-center justify-center rounded-full"
            style={{ background: 'radial-gradient(circle at 50% 35%, #1d6c76, #0e3b43 70%)' }}
          >
            <GoalIcon icon={icon} className="size-[17cqw] text-gold" />
          </div>
        </div>
        <p
          className="mt-[10cqw] w-full font-display leading-[1.15] font-bold break-words text-gold"
          style={{ fontSize: `${titleSize}cqw`, textShadow: '0 0.5cqw 2cqw rgb(8 37 43 / 0.6)' }}
        >
          {title}
        </p>
      </div>
    </div>
  )
})

export default GoalCardImage
