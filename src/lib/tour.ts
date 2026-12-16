// SR3 (Onboarding Tour): the Driver.js spotlight tour over the dashboard.
// Each step points at an element with a matching data-tour attribute.
import { driver, type DriveStep, type Driver } from 'driver.js'
import 'driver.js/dist/driver.css'
import type { TFunction } from 'i18next'

const STEPS = [
  { target: 'create', key: 'create' },
  { target: 'join', key: 'join' },
  { target: 'unpaid', key: 'unpaid' },
  { target: 'debts', key: 'debts' },
  { target: 'withdraw', key: 'withdraw' },
  { target: 'help', key: 'help' },
] as const

// The open step, for this tab only, so a refresh resumes it. A new tab or
// another browser never does.
const STEP_KEY = 'moneypot.tourStep'

export function savedTourStep(): number | null {
  const saved = Number(sessionStorage.getItem(STEP_KEY) ?? NaN)
  return Number.isInteger(saved) && saved >= 0 && saved < STEPS.length ? saved : null
}

export function forgetTourStep() {
  sessionStorage.removeItem(STEP_KEY)
}

/**
 * Opens the tour at a step. Skip, Done and Escape end it and forget the step.
 * `leave` closes it when the dashboard goes away, keeping the step so a
 * remount (or React's development double-mount) can resume it.
 */
export function startTour(t: TFunction, at = 0) {
  let leaving = false
  const steps: DriveStep[] = STEPS.map(({ target, key }, index) => ({
    element: `[data-tour="${target}"]`,
    popover: {
      title: t(`tour.${key}Title`),
      description: t(`tour.${key}Text`),
      // No Back on the first step.
      ...(index === 0 && { showButtons: ['next'] }),
    },
  }))

  const tour: Driver = driver({
    steps,
    popoverClass: 'mp-tour',
    showButtons: ['next', 'previous'],
    nextBtnText: t('tour.next'),
    prevBtnText: t('tour.back'),
    doneBtnText: t('tour.done'),
    // Escape still closes it; a stray tap on the dimmed page doesn't.
    allowClose: true,
    overlayClickBehavior: 'none',
    disableActiveInteraction: true,
    smoothScroll: true,
    overlayColor: '#0e3b43',
    overlayOpacity: 0.65,
    stagePadding: 6,
    stageRadius: 26,
    onPopoverRender(popover, { driver: active }) {
      const index = active.getActiveIndex() ?? 0
      const skip = document.createElement('button')
      skip.type = 'button'
      skip.className = 'mp-tour-skip'
      skip.textContent = t('tour.skip')
      skip.addEventListener('click', () => active.destroy())

      const dots = document.createElement('span')
      dots.className = 'mp-tour-dots'
      dots.setAttribute('role', 'img')
      dots.setAttribute('aria-label', t('tour.progress', { step: index + 1, total: STEPS.length }))
      STEPS.forEach((_, i) => {
        const dot = document.createElement('span')
        if (i === index) dot.className = 'mp-tour-dot-active'
        dots.append(dot)
      })

      const left = document.createElement('span')
      left.className = 'mp-tour-left'
      left.append(skip, dots)
      popover.footer.prepend(left)
    },
    onHighlighted(_element, _step, { driver: active }) {
      sessionStorage.setItem(STEP_KEY, String(active.getActiveIndex() ?? 0))
    },
    onDestroyed() {
      if (!leaving) forgetTourStep()
    },
  })
  tour.drive(at)
  return {
    isActive: () => tour.isActive(),
    leave() {
      leaving = true
      tour.destroy()
    },
  }
}

export type Tour = ReturnType<typeof startTour>
