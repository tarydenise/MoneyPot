import type { Stripe } from '@stripe/stripe-js'
import { loadStripe } from '@stripe/stripe-js/pure'

// Stripe.js loads only when someone first pays by card. The publishable key
// is meant for the browser; the secret key is in Convex only.
let stripe: Promise<Stripe | null> | undefined

export function getStripe(): Promise<Stripe | null> {
  const key = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
  if (!key) return Promise.reject(new Error('VITE_STRIPE_PUBLISHABLE_KEY is not set'))
  // Without developerTools off, Stripe puts a floating button on test-mode pages.
  stripe ??= loadStripe(key, { locale: 'en', developerTools: { assistant: { enabled: false } } })
  return stripe
}
