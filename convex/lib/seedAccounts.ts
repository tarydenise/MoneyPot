// The demo accounts (SRS Section 4 Demo and build spec section 7), shared by
// the seed mutation and the Node actions that run it.

export const SEED_PASSWORD = 'moneypot'
export const SEED_ACCOUNTS = {
  ava: { email: 'ava@example.com', name: 'Ava' },
  ben: { email: 'ben@example.com', name: 'Ben' },
} as const
export const CASEY_NAME = 'Casey'

// Reset Demo's "minutes until T".
export const RESET_MINUTES_MIN = 1
export const RESET_MINUTES_MAX = 1440
