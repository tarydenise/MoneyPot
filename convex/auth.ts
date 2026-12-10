import { Password } from '@convex-dev/auth/providers/Password'
import { convexAuth } from '@convex-dev/auth/server'
import { ConvexError } from 'convex/values'
import type { DataModel, Id } from './_generated/dataModel'
import type { MutationCtx } from './_generated/server'

export const NAME_MAX_LENGTH = 50

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password<DataModel>({
      profile(params) {
        const email = String(params.email ?? '').trim().toLowerCase()
        if (params.flow !== 'signUp') return { email }
        const name = String(params.name ?? '').trim()
        if (name.length === 0 || name.length > NAME_MAX_LENGTH) {
          throw new ConvexError({ code: 'NAME_INVALID' })
        }
        return { email, name }
      },
    }),
  ],
  callbacks: {
    // Every new account gets a $0 wallet.
    async afterUserCreatedOrUpdated(ctx, { userId, existingUserId }) {
      if (existingUserId !== null) return
      // Convex Auth types ctx loosely; it is this app's mutation context.
      const db = (ctx as unknown as MutationCtx).db
      const id = userId as Id<'users'>
      const wallet = await db
        .query('wallets')
        .withIndex('by_user', (q) => q.eq('userId', id))
        .first()
      if (wallet === null) {
        await db.insert('wallets', { userId: id, balanceCents: 0 })
      }
    },
  },
})
