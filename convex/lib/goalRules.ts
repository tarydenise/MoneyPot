// SR5 (Member Goals and Goal Card): the goal rules. Used by the server and by
// the goal fields on screen, so this file imports no Convex code.

export const GOAL_TITLE_MAX = 40

// In the order the icon picker shows them.
export const GOAL_ICONS = ['house', 'car', 'graduationCap', 'plane', 'gift', 'family', 'business', 'savings'] as const
export type GoalIconName = (typeof GOAL_ICONS)[number]
// The picker starts here, so a member who types only a title still gets an icon.
export const DEFAULT_GOAL_ICON: GoalIconName = 'savings'

export type Goal = { title: string; icon: GoalIconName }

/**
 * The goal to save: the title trimmed, or null for no goal when it's blank.
 * GOAL_TITLE_TOO_LONG when the trimmed title is over the limit.
 */
export function normalizeGoal(goal: Goal | null): { goal: Goal | null } | { problem: 'GOAL_TITLE_TOO_LONG' } {
  if (goal === null) return { goal: null }
  const title = goal.title.trim()
  if (title === '') return { goal: null }
  if ([...title].length > GOAL_TITLE_MAX) return { problem: 'GOAL_TITLE_TOO_LONG' }
  return { goal: { title, icon: goal.icon } }
}
