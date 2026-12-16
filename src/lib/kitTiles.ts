// SR6 (Announcement Room) video: makes the ZEGOCLOUD kit's tiles look like the
// room (Figure 15) and badges the recipient's tile. The kit gives each tile a
// stream element whose ID is "<room ID>_<user ID>", camera on or off, and its
// toolbar's leave button has a fixed ID. This marks the parts with our own
// data- attributes, and index.css (.room-video) styles them, so nothing
// depends on the kit's generated class names. Attributes only: no elements
// are added inside the kit, so its own rendering is never disturbed. The
// recipient's crown is drawn by the room above the kit, placed from the tile
// markKit returns.

export type TileMarks = {
  roomId: string
  /** The recipient's user ID once announced, until the room closes. */
  recipientId: string | null
}

// Tiles are about 3:4 (portrait), as in Figure 15.
const TILE_RATIO = 3 / 4

/** How many columns and rows fit n tiles in a w × h area, with each cell as close to 3:4 as possible. */
export function gridFor(n: number, w: number, h: number): { cols: number; rows: number } {
  let best = { cols: 1, rows: Math.max(n, 1), miss: Infinity }
  for (let cols = 1; cols <= Math.max(n, 1); cols++) {
    const rows = Math.ceil(n / cols)
    const miss = Math.abs(Math.log(w / cols / (h / rows) / TILE_RATIO))
    if (miss < best.miss - 1e-9) best = { cols, rows, miss }
  }
  return { cols: best.cols, rows: best.rows }
}

const MARKS = ['data-mp-tile', 'data-mp-recipient', 'data-mp-list', 'data-mp-fill', 'data-mp-root', 'data-mp-footer'] as const
type Mark = (typeof MARKS)[number]

/**
 * Marks the kit's parts inside host (the video area). Safe to run as often as
 * the kit changes: each run also clears marks from anything that no longer
 * qualifies, since the kit rebuilds its layout as people join and leave.
 * Returns the recipient's tile (gold frame), or null.
 */
export function markKit(host: HTMLElement, { roomId, recipientId }: TileMarks): Element | null {
  const marks = new Map<Element, Map<Mark, string>>()
  const add = (el: Element, name: Mark, value = '') => {
    if (!marks.has(el)) marks.set(el, new Map())
    marks.get(el)!.set(name, value)
  }

  const prefix = `${roomId}_`
  const tiles = new Set<Element>()
  let recipientTile: Element | null = null
  for (const stream of Array.from(host.querySelectorAll('[id]'))) {
    const tile = stream.parentElement
    if (!stream.id.startsWith(prefix) || tile === null || tile === host) continue
    tiles.add(tile)
    add(tile, 'data-mp-tile')
    const userId = stream.id.slice(prefix.length).split('_')[0]
    if (userId === recipientId) {
      add(tile, 'data-mp-recipient')
      recipientTile = tile
    }
  }

  const leave = host.querySelector('#ZegoRoomLeaveButton, #ZegoRoomMobileLeaveButton')
  const footer = host.querySelector('#ZegoRoomFooter') ?? leave?.parentElement ?? null
  const root = footer?.parentElement ?? null
  if (footer !== null && root !== null && root !== host) {
    add(footer, 'data-mp-footer')
    add(root, 'data-mp-root')
  }

  // The list: the one parent all the tiles share, inside the kit's root.
  const parents = new Set(Array.from(tiles, (tile) => tile.parentElement))
  const list = parents.size === 1 ? [...parents][0] : null
  if (list !== null && list !== host && list !== root) {
    add(list, 'data-mp-list')
    // Everything between the list and the video area fills it.
    for (let el = list.parentElement; el !== null && el !== host; el = el.parentElement) add(el, 'data-mp-fill')
  }

  for (const name of MARKS) {
    for (const el of Array.from(host.querySelectorAll(`[${name}]`))) {
      if (!marks.get(el)?.has(name)) el.removeAttribute(name)
    }
  }
  for (const [el, names] of marks) {
    for (const [name, value] of names) if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }

  if (list !== null) {
    const { width, height } = list.getBoundingClientRect()
    if (width > 0 && height > 0) {
      const { cols, rows } = gridFor(tiles.size, width, height)
      host.style.setProperty('--mp-cols', String(cols))
      host.style.setProperty('--mp-rows', String(rows))
    }
  }
  return recipientTile
}
