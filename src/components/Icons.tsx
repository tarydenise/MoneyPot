import type { CSSProperties, ReactNode, SVGProps } from 'react'
import type { GoalIconName } from '../../convex/lib/goalRules'

/** The logo: a pot of gold. */
export function PotLogo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <g fill="#f7c95e" stroke="#b9861f" strokeWidth="1">
        <circle cx="15" cy="17" r="5" />
        <circle cx="33" cy="17" r="5" />
        <circle cx="20" cy="12" r="5.5" />
        <circle cx="28" cy="12" r="5.5" />
        <circle cx="24" cy="8" r="5" />
        <circle cx="24" cy="17" r="6" />
      </g>
      <path d="M9 22h30c0 12-5 20-15 20S9 34 9 22Z" fill="#2b5560" stroke="#8fb5b3" strokeWidth="1.5" />
      <rect x="5" y="18" width="38" height="5.5" rx="2.75" fill="#3d6b75" stroke="#8fb5b3" strokeWidth="1.5" />
      <path d="M14 42l-1 3m21-3 1 3" stroke="#8fb5b3" strokeWidth="2" strokeLinecap="round" />
      <path d="m42 5 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" fill="#fff3cf" />
    </svg>
  )
}

/** The faint pot drawing behind dark teal panels. */
export function PotOutline({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 200 180" className={className} style={style} fill="none" stroke="currentColor" strokeWidth="7" aria-hidden="true">
      <circle cx="55" cy="52" r="24" />
      <circle cx="82" cy="30" r="24" />
      <circle cx="118" cy="30" r="24" />
      <circle cx="145" cy="52" r="24" />
      <circle cx="100" cy="48" r="24" />
      <rect x="10" y="68" width="180" height="24" rx="12" />
      <path d="M26 92c0 48 24 84 74 84s74-36 74-84" />
    </svg>
  )
}

function LineIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  )
}

export const AlertIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 7v6m0 4h.01" />
  </LineIcon>
)

export const BellIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 3 8H3c1-1 3-2 3-8Zm4 11a2 2 0 0 0 4 0" />
  </LineIcon>
)

export const CheckIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className} strokeWidth="3.5">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </LineIcon>
)

export const StarIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className} fill="currentColor">
    <path d="m12 3 2.7 5.8 6.3.8-4.6 4.3 1.2 6.3-5.6-3.1-5.6 3.1 1.2-6.3L3 9.6l6.3-.8Z" />
  </LineIcon>
)

export const FrozenIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 2 3-2M9 20l3-2 3 2" />
  </LineIcon>
)

export const BankIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <path d="M3 10h18L12 4ZM5 10v8m4.5-8v8m5-8v8M19 10v8M3 20h18" />
  </LineIcon>
)

export const LockIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </LineIcon>
)

export const SparkleIcon = ({ className, style }: { className?: string; style?: CSSProperties }) => (
  <svg viewBox="0 0 24 24" className={className} style={style} fill="currentColor" aria-hidden="true">
    <path d="M12 0c1 8 4 11 12 12-8 1-11 4-12 12-1-8-4-11-12-12 8-1 11-4 12-12Z" />
  </svg>
)

export const CrownIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 64 44" className={className} aria-hidden="true">
    <path d="M4 10 18 24 32 2l14 22L60 10l-5 32H9Z" fill="#e0ae3f" stroke="#b9861f" strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M9 36h46l-1 6H10Z" fill="#b9861f" />
  </svg>
)

export const ShieldIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6Z" />
  </LineIcon>
)

export const HelpIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3m.1 4h.01" />
  </LineIcon>
)

export const CompassIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="m16.2 7.8-2.1 6.3-6.3 2.1 2.1-6.3Z" />
  </LineIcon>
)

export const GlobeIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="M2 12h20M12 2c2.8 2.8 4 6.2 4 10s-1.2 7.2-4 10c-2.8-2.8-4-6.2-4-10s1.2-7.2 4-10Z" />
  </LineIcon>
)

export const PencilIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z" />
    <path d="m13.5 6.5 4 4" />
  </LineIcon>
)

export const DownloadIcon = ({ className }: { className?: string }) => (
  <LineIcon className={className}>
    <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />
  </LineIcon>
)

// SR5 (Member Goals and Goal Card): one line icon per goal kind.
const GOAL_ICON_PATHS: Record<GoalIconName, ReactNode> = {
  house: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
      <path d="M10 21v-6h4v6" />
    </>
  ),
  car: (
    <>
      <path d="M5 16.5H3.5a.5.5 0 0 1-.5-.5v-2.6a2 2 0 0 1 1.3-1.9L6 10.8l1.7-3.5A2 2 0 0 1 9.5 6.2h5a2 2 0 0 1 1.8 1.1l1.7 3.5 1.7.7a2 2 0 0 1 1.3 1.9V16a.5.5 0 0 1-.5.5H19" />
      <path d="M9 16.5h6M6 10.8h12" />
      <circle cx="7" cy="16.5" r="2" />
      <circle cx="17" cy="16.5" r="2" />
    </>
  ),
  graduationCap: (
    <>
      <path d="M2 9.5 12 5l10 4.5L12 14Z" />
      <path d="M6 11.3V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.7M22 9.5V15" />
    </>
  ),
  // An airplane seen from above, flying up and to the right: travel.
  plane: (
    <path
      transform="rotate(45 12 12)"
      d="M12 2.5c.8 0 1.4.9 1.4 2V9.2l7.1 4.3v2.3l-7.1-2.3v4.3l2.3 1.8v2l-3.7-1-3.7 1v-2l2.3-1.8v-4.3l-7.1 2.3v-2.3l7.1-4.3V4.5c0-1.1.6-2 1.4-2Z"
    />
  ),
  gift: (
    <>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8M12 8v13" />
      <path d="M12 8C10.5 5 7.5 4.3 7 6.3S9.5 8 12 8Zm0 0c1.5-3 4.5-3.7 5-1.7S14.5 8 12 8Z" />
    </>
  ),
  family: (
    <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 20v-1a6 6 0 0 1 12 0v1" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M16 14.1a4.5 4.5 0 0 1 5 4.4V20" />
    </>
  ),
  business: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12.5h18" />
    </>
  ),
  savings: (
    <>
      <path d="M18.5 9.2 20 6.5v3.8a6 6 0 0 1 1.3 2.2H22v3h-1.2a6.5 6.5 0 0 1-2.8 2.7V21h-3v-1.4a9 9 0 0 1-4 0V21H8v-2.8A6.3 6.3 0 0 1 4.5 12.6 6.8 6.8 0 0 1 11.5 7a7.5 7.5 0 0 1 7 2.2Z" />
      <path d="M4.6 12.2C3.3 12 2.5 11.1 2.5 10M10 9.5a5 5 0 0 1 3 0M16 12h.01" />
    </>
  ),
}

export const GoalIcon = ({ icon, className }: { icon: GoalIconName; className?: string }) => (
  <LineIcon className={className}>{GOAL_ICON_PATHS[icon]}</LineIcon>
)
