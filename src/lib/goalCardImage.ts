import { toCanvas } from 'html-to-image'

// SR5 (Member Goals and Goal Card): the browser makes the image and downloads
// it. Nothing is uploaded or stored.

export const GOAL_CARD_WIDTH = 1080
export const GOAL_CARD_HEIGHT = 1920
const TEAL = '#0e3b43'

/**
 * Draws the goal card on screen into a 1080×1920 PNG and downloads it. The
 * image keeps the screen's fonts (html-to-image embeds the app's @font-face
 * rules) but has square corners and no transparency: the rounded corners are
 * for the screen only.
 */
export async function downloadGoalCard(node: HTMLElement) {
  await document.fonts.ready
  const options = {
    pixelRatio: GOAL_CARD_WIDTH / node.offsetWidth,
    backgroundColor: TEAL,
    style: { borderRadius: '0' },
    // html-to-image copies each element's computed styles, but rounds every
    // font size down and takes 0.1px off, which can move line breaks. Leaving
    // font-size out keeps each text's own inline size (in cqw), as on screen.
    includeStyleProperties: [...getComputedStyle(document.documentElement)].filter((name) => name !== 'font-size'),
  }
  // Safari can leave web fonts out of the first render, so render twice and keep the second.
  await toCanvas(node, options)
  const drawn = await toCanvas(node, options)

  // Exactly 1080×1920, whatever the card's width on screen rounded to.
  const canvas = document.createElement('canvas')
  canvas.width = GOAL_CARD_WIDTH
  canvas.height = GOAL_CARD_HEIGHT
  const context = canvas.getContext('2d')!
  context.fillStyle = TEAL
  context.fillRect(0, 0, GOAL_CARD_WIDTH, GOAL_CARD_HEIGHT)
  context.drawImage(drawn, 0, 0, GOAL_CARD_WIDTH, GOAL_CARD_HEIGHT)

  const link = document.createElement('a')
  link.href = canvas.toDataURL('image/png')
  link.download = 'moneypot-goal-card.png'
  document.body.append(link)
  link.click()
  link.remove()
}
