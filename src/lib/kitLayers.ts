// SR6 (Announcement Room) video: the ZEGOCLOUD kit puts some layers straight
// on the page body. Its toasts and confirm dialogs are React roots on empty
// divs that the kit never removes, so these helpers move them into the video
// area, where nothing from the kit can cover the room's chat, message box or
// bursts. The video area's CSS (.room-video) keeps the kit's fixed-position
// toolbar inside it too.
//
// Everything else the kit adds to the body (its "Resume" sound prompt, a copy
// helper, a file picker, download links) it later removes with
// document.body.removeChild, which fails if the element has moved. Those are
// left where the kit put them. The sound prompt is hidden by CSS and replaced
// by the room's own "Tap for sound" button (watchSoundPrompt).

// Layers the kit has put on the body, kept for the next room screen.
const kitLayers = new Set<Element>()
let parking: HTMLDivElement | null = null

/** A hidden place for the kit's layers while no room screen is open. */
function parkingSpot(): HTMLDivElement {
  if (parking === null || !parking.isConnected) {
    parking = document.createElement('div')
    parking.hidden = true
    document.body.append(parking)
  }
  return parking
}

/**
 * A toast or dialog holder: a div with no ID or class, as the kit makes them.
 * What the kit later removes (the sound prompt has a class; the copy helper,
 * file picker and download links aren't divs) never matches.
 */
function isKitHolder(node: Node): node is HTMLDivElement {
  return node instanceof HTMLDivElement && node !== parking && node.id === '' && node.className === ''
}

/**
 * Imports the kit, noting the toast holders it puts on the body as it loads.
 */
export async function importKit() {
  const before = new Set(document.body.children)
  const kit = await import('@zegocloud/zego-uikit-prebuilt')
  for (const child of Array.from(document.body.children)) {
    if (!before.has(child) && isKitHolder(child)) kitLayers.add(child)
  }
  return kit
}

/**
 * While the room screen is open: the kit's toast and dialog holders live
 * inside host, and any new holder the kit adds to the body moves there too.
 * Returns the function that parks them again.
 */
export function keepKitInside(host: HTMLElement): () => void {
  for (const layer of kitLayers) host.append(layer)
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const node of Array.from(change.addedNodes)) {
        if (!isKitHolder(node)) continue
        kitLayers.add(node)
        host.append(node)
      }
    }
  })
  observer.observe(document.body, { childList: true })
  return () => {
    observer.disconnect()
    const spot = parkingSpot()
    for (const layer of kitLayers) spot.append(layer)
  }
}

/**
 * Calls onChange with the kit's "Resume" sound prompt while it's on the page
 * (iPhone Safari blocks sound until a tap), and with null once it's gone.
 * Clicking the prompt runs the kit's own resume, which plays the sound and
 * removes the prompt.
 */
export function watchSoundPrompt(onChange: (prompt: HTMLElement | null) => void): () => void {
  const check = () => onChange(document.querySelector<HTMLElement>('body > .zg_autoplay_mask'))
  check()
  const observer = new MutationObserver(check)
  observer.observe(document.body, { childList: true })
  return () => observer.disconnect()
}
