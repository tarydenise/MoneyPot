/** A name's initials: the first letters of its first and last words, in capitals. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/)
  return [words[0], words.length > 1 ? words[words.length - 1] : '']
    .map((word) => [...word][0] ?? '')
    .join('')
    .toUpperCase()
}

/**
 * The initials placeholder as an image, for screens we don't draw ourselves
 * (the video kit's camera-off bubbles). Same colors as Avatar.
 */
export function initialsImage(name: string): string {
  const text = initialsOf(name).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">` +
    `<circle cx="100" cy="100" r="100" fill="#c9d6e8"/>` +
    `<text x="100" y="100" dy="0.35em" text-anchor="middle" font-family="DM Sans, Arial, sans-serif" font-size="80" font-weight="600" fill="#0e3b43">${text}</text>` +
    `</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
