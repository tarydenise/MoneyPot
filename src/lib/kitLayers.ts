// SR6 (Announcement Room) video: the ZEGOCLOUD kit puts some layers straight
// on the page body (its toasts, confirm dialogs and the "Resume" sound
// prompt). These helpers move them into the video area, so nothing from the
// kit covers the room's chat, message box or burst buttons. The video area's
// CSS (.room-video) keeps the kit's fixed-position toolbar inside it too.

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
 * Imports the kit, noting any layers it puts on the body as it loads (the kit
 * makes its toast layers then).
 */
export async function importKit() {
  const before = new Set(document.body.children)
  const kit = await import('@zegocloud/zego-uikit-prebuilt')
  for (const child of Array.from(document.body.children)) {
    if (!before.has(child) && child !== parking && child.id !== 'root') kitLayers.add(child)
  }
  return kit
}

/**
 * While the room screen is open: the kit's layers live inside host, and any
 * new layer the kit adds to the body moves there too. Returns the function
 * that parks them again.
 */
export function keepKitInside(host: HTMLElement): () => void {
  const adopt = (node: Element) => {
    kitLayers.add(node)
    host.append(node)
  }
  for (const layer of kitLayers) host.append(layer)
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const node of Array.from(change.addedNodes)) {
        if (node instanceof Element && node !== parking && node.id !== 'root') adopt(node)
      }
    }
  })
  observer.observe(document.body, { childList: true })
  return () => {
    observer.disconnect()
    const spot = parkingSpot()
    for (const layer of kitLayers) {
      // The sound prompt belongs to one call; the next call makes its own.
      if (layer.classList.contains('zg_autoplay_mask')) {
        layer.remove()
        kitLayers.delete(layer)
      } else spot.append(layer)
    }
  }
}
