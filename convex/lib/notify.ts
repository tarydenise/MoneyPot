import type { Infer } from 'convex/values'
import type { Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import type { notificationKind } from '../schema'

/** Adds a notification inside the app. Its text is built on screen, so it's translated. */
export async function notify(
  ctx: MutationCtx,
  userId: Id<'users'>,
  kind: Infer<typeof notificationKind>,
  at: number,
  params: Record<string, string | number>,
) {
  await ctx.db.insert('notifications', { userId, kind, params, at })
}
