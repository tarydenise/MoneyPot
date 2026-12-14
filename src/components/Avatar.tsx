/** The initials placeholder. Profile pictures come with the profile page. */
export default function Avatar({ name, className = 'size-10 text-sm' }: { name: string; className?: string }) {
  const words = name.trim().split(/\s+/)
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : '']
    .map((word) => [...word][0] ?? '')
    .join('')
    .toUpperCase()
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-avatar font-semibold text-teal-dark ${className}`}
    >
      {initials}
    </span>
  )
}
