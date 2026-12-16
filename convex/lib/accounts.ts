import type { Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'

/**
 * Convex Auth's afterUserCreatedOrUpdated. It runs on sign-up and on every
 * login; only a new account (no existing user) gets a $0 wallet and a pending
 * Onboarding Tour (SR3), so a later login never launches the tour.
 */
export async function onUserCreatedOrUpdated(
  db: MutationCtx['db'],
  { userId, existingUserId }: { userId: Id<'users'>; existingUserId: Id<'users'> | null },
) {
  if (existingUserId !== null) return
  const wallet = await db
    .query('wallets')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first()
  if (wallet === null) await db.insert('wallets', { userId, balanceCents: 0 })
  await db.patch('users', userId, { tourPending: true })
}
