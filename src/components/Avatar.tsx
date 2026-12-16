import { initialsOf } from '../lib/initials'

/** The initials placeholder. Profile pictures come with the profile page. */
export default function Avatar({ name, className = 'size-10 text-sm' }: { name: string; className?: string }) {
  const initials = initialsOf(name)
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-avatar font-semibold text-teal-dark ${className}`}
    >
      {initials}
    </span>
  )
}
