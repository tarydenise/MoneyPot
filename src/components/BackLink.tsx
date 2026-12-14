import { Link } from 'react-router'

type Props = { label: string } & ({ to: string } | { onClick: () => void })

/** The "← Dashboard" link above a page's title. */
export default function BackLink({ label, ...target }: Props) {
  const className = 'max-w-full self-start truncate font-semibold text-teal-mid hover:underline'
  const text = `← ${label}`
  if ('to' in target) {
    return (
      <Link to={target.to} className={className}>
        {text}
      </Link>
    )
  }
  return (
    <button type="button" onClick={target.onClick} className={className}>
      {text}
    </button>
  )
}
