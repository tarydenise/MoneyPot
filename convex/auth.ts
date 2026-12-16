import { Password } from '@convex-dev/auth/providers/Password'
import { convexAuth } from '@convex-dev/auth/server'
import { ConvexError } from 'convex/values'
import type { DataModel, Id } from './_generated/dataModel'
import type { MutationCtx } from './_generated/server'
import { onUserCreatedOrUpdated } from './lib/accounts'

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
    // A new account gets a $0 wallet and a pending Onboarding Tour.
    async afterUserCreatedOrUpdated(ctx, { userId, existingUserId }) {
      // Convex Auth types ctx loosely; it is this app's mutation context.
      await onUserCreatedOrUpdated((ctx as unknown as MutationCtx).db, {
        userId: userId as Id<'users'>,
        existingUserId: existingUserId as Id<'users'> | null,
      })
    },
  },
})
