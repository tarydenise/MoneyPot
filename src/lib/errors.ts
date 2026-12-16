import { ConvexError } from 'convex/values'

// Server error codes (ConvexError data) to translation keys.
const CODES: Record<string, string> = {
  NAME_INVALID: 'errors.nameInvalid',
  NOT_SIGNED_IN: 'errors.notSignedIn',
  NOT_ADMIN: 'errors.notAdmin',
  MINUTES_INVALID: 'errors.minutesInvalid',
  TIME_INVALID: 'errors.timeInvalid',
  STRIPE_FAILED: 'errors.stripeFailed',
  GROUP_NAME_INVALID: 'errors.groupNameInvalid',
  CONTRIBUTION_INVALID: 'errors.contributionInvalid',
  MEMBER_COUNT_INVALID: 'errors.memberCountInvalid',
  GROUP_LIMIT: 'errors.groupLimit',
  WALLET_TOO_LOW: 'errors.walletTooLow',
  INVITE_CODE_INVALID: 'errors.inviteCodeInvalid',
  GROUP_NOT_JOINING: 'errors.groupNotJoining',
  NOT_ORGANIZER: 'errors.notOrganizer',
  NOT_ENOUGH_MEMBERS: 'errors.notEnoughMembers',
  INVITE_GONE: 'errors.inviteGone',
  ALREADY_MEMBER: 'errors.alreadyMember',
  CONTRIBUTION_NOT_FOUND: 'errors.contributionNotFound',
  CONTRIBUTION_PAID: 'errors.contributionPaid',
  DEADLINE_PASSED: 'errors.deadlinePassed',
  CARD_PAYMENT_OPEN: 'errors.cardPaymentOpen',
  ACCOUNT_FROZEN: 'errors.accountFrozen',
  DEBT_NOT_FOUND: 'errors.debtNotFound',
  DEBT_REPAID: 'errors.debtRepaid',
  DEBT_CHANGED: 'errors.debtChanged',
  PAYMENT_FAILED: 'errors.paymentFailed',
  WITHDRAWAL_INVALID: 'errors.withdrawalInvalid',
  WITHDRAWAL_OVER_BALANCE: 'errors.withdrawalOverBalance',
  NOT_MEMBER: 'errors.notMember',
  GROUP_NOT_ACTIVE: 'errors.groupNotActive',
  NO_SAVED_CARD: 'errors.noSavedCard',
  REQUEST_GROUP_NOT_ACTIVE: 'errors.requestGroupNotActive',
  REQUESTS_CLOSED: 'errors.requestsClosed',
  ALREADY_RECEIVED: 'errors.alreadyReceived',
  REQUESTS_UNAVAILABLE: 'errors.requestsUnavailable',
  REQUEST_OPEN: 'errors.requestOpen',
  REASON_INVALID: 'errors.reasonInvalid',
  REQUESTER_CANNOT_VOTE: 'errors.requesterCannotVote',
  VOTING_CLOSED: 'errors.votingClosed',
  NOT_REQUESTER: 'errors.notRequester',
  GOAL_TITLE_TOO_LONG: 'errors.goalTitleTooLong',
  GOAL_LOCKED: 'errors.goalLocked',
  ROOM_CLOSED: 'errors.roomClosed',
  CHAT_INVALID: 'errors.chatInvalid',
  BURST_INVALID: 'errors.burstInvalid',
  BURST_TOO_SOON: 'errors.burstTooSoon',
}

/** The translation key for an error from a Convex call. */
export function errorKey(error: unknown, fallback = 'errors.generic'): string {
  if (error instanceof ConvexError) {
    const code = (error.data as { code?: string } | undefined)?.code
    if (code !== undefined && CODES[code] !== undefined) return CODES[code]
  }
  return fallback
}
