import { ConvexError, v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'
import { goalIcon } from '../schema'
import { normalizeGoal, type Goal } from './goalRules'

/** A goal: a title and an icon, or null for no goal. */
export const goalValue = v.union(v.null(), v.object({ title: v.string(), icon: goalIcon }))

/** The goal to save, as membership or invite fields. Throws on a title that's too long. */
export function goalFields(input: Goal | null) {
  const result = normalizeGoal(input)
  if ('problem' in result) throw new ConvexError({ code: result.problem })
  return { goalTitle: result.goal?.title, goalIcon: result.goal?.icon }
}

/** The goal saved on a membership or pending invite, or null. */
export function goalOf(row: Pick<Doc<'memberships'>, 'goalTitle' | 'goalIcon'>): Goal | null {
  return row.goalTitle !== undefined && row.goalIcon !== undefined ? { title: row.goalTitle, icon: row.goalIcon } : null
}

/** Goals can change while the group is Joining or Active. */
export const goalsOpen = (group: Doc<'groups'>) => group.status === 'joining' || group.status === 'active'

/**
 * Whether the user received the pot in this group: they're the recipient of a
 * round already processed, whatever its size (smaller, one that repaid debts,
 * or $0).
 */
export async function receivedPot(ctx: QueryCtx, groupId: Id<'groups'>, userId: Id<'users'>) {
  const rounds = await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
    .collect()
  return rounds.some((r) => r.processedAt !== undefined && r.recipientId === userId)
}
