import type { Frequency } from './time'

// The input rules for a new group (SRS Section 4 Testing, MH1). Used by the
// server and by the Create group form, so this file imports no Convex code.

export const GROUP_NAME_MAX = 40
export const CONTRIBUTION_MIN_CENTS = 1_000
export const CONTRIBUTION_MAX_CENTS = 100_000
export const MEMBERS_MIN = 2
export const MEMBERS_MAX: Record<Frequency, number> = { weekly: 80, biweekly: 40, monthly: 20 }

// A user can be in at most this many groups that aren't Completed or Cancelled.
export const GROUP_LIMIT = 5
// A group that hasn't started this many days after creation is cancelled.
export const CANCEL_AFTER_DAYS = 14

export type GroupDetails = {
  name: string
  contributionCents: number
  frequency: Frequency
  memberCount: number
}

export const nameIsValid = (name: string) => {
  const length = [...name.trim()].length
  return length >= 1 && length <= GROUP_NAME_MAX
}

/** Whole dollars, $10 to $1,000. */
export const contributionIsValid = (cents: number) =>
  Number.isInteger(cents) && cents % 100 === 0 && cents >= CONTRIBUTION_MIN_CENTS && cents <= CONTRIBUTION_MAX_CENTS

export const memberCountIsValid = (count: number, frequency: Frequency) =>
  Number.isInteger(count) && count >= MEMBERS_MIN && count <= MEMBERS_MAX[frequency]

/** The first rule the details break, as an error code, or null. */
export function groupDetailsProblem(details: GroupDetails) {
  if (!nameIsValid(details.name)) return 'GROUP_NAME_INVALID'
  if (!contributionIsValid(details.contributionCents)) return 'CONTRIBUTION_INVALID'
  if (!memberCountIsValid(details.memberCount, details.frequency)) return 'MEMBER_COUNT_INVALID'
  return null
}
