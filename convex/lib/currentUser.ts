import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError } from 'convex/values'
import type { Doc } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'

/** The logged-in user, or a NOT_SIGNED_IN error. */
export async function requireUser(ctx: QueryCtx): Promise<Doc<'users'>> {
  const userId = await getAuthUserId(ctx)
  const user = userId && (await ctx.db.get('users', userId))
  if (!user) throw new ConvexError({ code: 'NOT_SIGNED_IN' })
  return user
}
