import { authTables } from '@convex-dev/auth/server'
import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

// Every amount is whole cents (an integer). Every app time is MoneyPot time
// in milliseconds from lib/clock.ts, never _creationTime or the device clock.

export const frequency = v.union(v.literal('weekly'), v.literal('biweekly'), v.literal('monthly'))
// What the organizer enters on Create group. The rules are in lib/groupRules.ts.
export const groupDetails = v.object({
  name: v.string(),
  contributionCents: v.number(),
  frequency,
  memberCount: v.number(),
})
export const groupStatus = v.union(
  v.literal('joining'),
  v.literal('active'),
  v.literal('completed'),
  v.literal('cancelled'),
)
export const autopaySource = v.union(v.literal('wallet'), v.literal('card'), v.literal('walletThenCard'))
export const goalIcon = v.union(
  v.literal('house'),
  v.literal('car'),
  v.literal('graduationCap'),
  v.literal('plane'),
  v.literal('gift'),
  v.literal('family'),
  v.literal('business'),
  v.literal('savings'),
)
export const paySource = v.union(v.literal('card'), v.literal('wallet'))
export const contributionStatus = v.union(v.literal('unpaid'), v.literal('paid'), v.literal('missed'))
export const depositState = v.union(
  v.literal('unused'),
  v.literal('used'),
  v.literal('refunded'),
  v.literal('returned'),
)
export const notificationKind = v.union(
  v.literal('memberJoined'),
  v.literal('inviteDeclined'),
  v.literal('groupCancelled'),
  v.literal('contributionReminder'),
  v.literal('payoutAnnounced'),
  v.literal('roomOpened'),
)
export const cardPaymentStatus = v.union(
  v.literal('open'),
  v.literal('succeeded'),
  v.literal('cancelled'),
  v.literal('failed'),
)
// What a successful card payment did. toWallet: the money went to the payer's
// wallet, because they couldn't create or join any more, or the debt's owed
// amount had changed. paid: a contribution was paid. repaid: a debt was repaid.
export const cardPaymentOutcome = v.union(
  v.literal('created'),
  v.literal('joined'),
  v.literal('toWallet'),
  v.literal('paid'),
  v.literal('repaid'),
)
export const withdrawalStatus = v.union(v.literal('pending'), v.literal('complete'), v.literal('refused'))
// SR4 (Language Options): the languages the app offers. English is the fallback.
export const LANGUAGES = ['en', 'to'] as const
export const language = v.union(v.literal('en'), v.literal('to'))
export const seedKey = v.union(v.literal('ava'), v.literal('ben'), v.literal('casey'))

// Money entry labels (build spec section 6), plus the seed-only Starting balance.
export const moneyEntryKind = v.union(
  v.literal('securityDeposit'),
  v.literal('contribution'),
  v.literal('contributionFromDeposit'),
  v.literal('pot'),
  v.literal('refund'),
  v.literal('returnedDeposit'),
  v.literal('debtRepayment'),
  v.literal('withdrawal'),
  v.literal('withdrawalReturned'),
  v.literal('startingBalance'),
)
// Where money in an entry comes from and goes to. A wallet side carries the
// wallet's user; the wallet changes in the same mutation that writes the entry.
// held: card money for a debt that had changed, on its way to the payer's wallet.
export const moneySide = v.union(
  v.literal('wallet'),
  v.literal('card'),
  v.literal('group'),
  v.literal('securityDeposit'),
  v.literal('held'),
  v.literal('bank'),
  v.literal('seed'),
)

export default defineSchema({
  ...authTables,

  users: defineTable({
    // Convex Auth fields
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    // MoneyPot fields
    pictureId: v.optional(v.id('_storage')),
    language: v.optional(language),
    stripeCustomerId: v.optional(v.string()),
    // SR3: set at sign-up, cleared when the Onboarding Tour opens.
    tourPending: v.optional(v.boolean()),
    // Set only by the seed. Ava is the only admin (she sees the Demo menu).
    isAdmin: v.optional(v.boolean()),
    seedKey: v.optional(seedKey),
  })
    .index('email', ['email'])
    .index('phone', ['phone'])
    .index('by_seedKey', ['seedKey']),

  savedCards: defineTable({
    userId: v.id('users'),
    stripePaymentMethodId: v.string(),
    brand: v.string(),
    last4: v.string(),
  }).index('by_user', ['userId']),

  groups: defineTable({
    name: v.string(),
    contributionCents: v.number(),
    frequency,
    memberCount: v.number(),
    organizerId: v.id('users'),
    status: groupStatus,
    inviteCode: v.string(),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    cancelsAt: v.number(),
    endedAt: v.optional(v.number()),
    // Contributions held for the current round. Security deposits are separate.
    balanceCents: v.number(),
  })
    .index('by_inviteCode', ['inviteCode'])
    .index('by_status_cancelsAt', ['status', 'cancelsAt']),

  memberships: defineTable({
    groupId: v.id('groups'),
    userId: v.id('users'),
    joinedAt: v.number(),
    autopayOn: v.boolean(),
    autopaySource: v.optional(autopaySource),
    // The saved card autopay charges, for the card sources.
    autopayCardId: v.optional(v.id('savedCards')),
    goalTitle: v.optional(v.string()),
    goalIcon: v.optional(goalIcon),
  })
    .index('by_group', ['groupId'])
    .index('by_user', ['userId'])
    .index('by_group_user', ['groupId', 'userId']),

  pendingInvites: defineTable({
    userId: v.id('users'),
    groupId: v.id('groups'),
    enteredAt: v.number(),
    // SR5: the goal typed on the invite page, saved on Accept and pay. It
    // moves to the membership when the security deposit is paid.
    goalTitle: v.optional(v.string()),
    goalIcon: v.optional(goalIcon),
  })
    .index('by_user', ['userId'])
    .index('by_group', ['groupId'])
    .index('by_user_group', ['userId', 'groupId']),

  // All rounds are made when the group starts. The current round is the
  // lowest-numbered round not yet processed.
  rounds: defineTable({
    groupId: v.id('groups'),
    number: v.number(),
    dueAt: v.number(),
    // When members still Unpaid are reminded. Set while the round is the
    // current one, and cleared once the reminder is sent.
    remindAt: v.optional(v.number()),
    // SR6 (Announcement Room). Set while the room waits to open (cleared when
    // it opens), then while it's open (cleared when it closes).
    roomOpensAt: v.optional(v.number()),
    roomClosesAt: v.optional(v.number()),
    processedAt: v.optional(v.number()),
    recipientId: v.optional(v.id('users')),
    potCents: v.optional(v.number()),
    chosenBy: v.optional(v.union(v.literal('request'), v.literal('draw'))),
  })
    .index('by_group_number', ['groupId', 'number'])
    .index('by_processedAt_dueAt', ['processedAt', 'dueAt'])
    .index('by_remindAt', ['remindAt'])
    .index('by_roomOpensAt', ['roomOpensAt'])
    .index('by_roomClosesAt', ['roomClosesAt']),

  // Made when a round becomes the current round.
  contributions: defineTable({
    roundId: v.id('rounds'),
    groupId: v.id('groups'),
    userId: v.id('users'),
    status: contributionStatus,
    coveredByDeposit: v.boolean(),
    paidAt: v.optional(v.number()),
    source: v.optional(paySource),
    autopay: v.optional(v.boolean()),
  })
    .index('by_round', ['roundId'])
    .index('by_round_user', ['roundId', 'userId'])
    .index('by_user', ['userId']),

  securityDeposits: defineTable({
    groupId: v.id('groups'),
    userId: v.id('users'),
    amountCents: v.number(),
    state: depositState,
    source: paySource,
    paidAt: v.number(),
    usedForContributionId: v.optional(v.id('contributions')),
  })
    .index('by_group', ['groupId'])
    .index('by_user', ['userId'])
    .index('by_group_user', ['groupId', 'userId']),

  // A card payment opened at Stripe (security deposit, contribution or debt).
  cardPayments: defineTable({
    userId: v.id('users'),
    stripePaymentIntentId: v.string(),
    purpose: v.union(v.literal('securityDeposit'), v.literal('contribution'), v.literal('debtRepayment')),
    amountCents: v.number(),
    status: cardPaymentStatus,
    autopay: v.optional(v.boolean()),
    // The group being joined or contributed to. For a new group, it's set once
    // the group exists.
    groupId: v.optional(v.id('groups')),
    // A new group's details, kept until its security deposit is paid.
    groupDraft: v.optional(groupDetails),
    contributionId: v.optional(v.id('contributions')),
    debtId: v.optional(v.id('debts')),
    createdAt: v.number(),
    outcome: v.optional(cardPaymentOutcome),
  })
    .index('by_paymentIntent', ['stripePaymentIntentId'])
    .index('by_user_status', ['userId', 'status'])
    .index('by_group_status', ['groupId', 'status'])
    .index('by_status', ['status']),

  // A withdrawal sent to the shared connected account. The withdrawal's
  // status is read from here; its money entry is never edited.
  transfers: defineTable({
    userId: v.id('users'),
    stripeTransferId: v.optional(v.string()),
    amountCents: v.number(),
    status: withdrawalStatus,
    // Written in the same mutation as the transfer, just after it.
    moneyEntryId: v.optional(v.id('moneyEntries')),
    // The wallet right after the withdrawal, for the receipt.
    walletAfterCents: v.number(),
    createdAt: v.number(),
    // While Pending: when the safety check may try again. Real server time,
    // like scheduledJob.runAt, not MoneyPot time.
    nextTryAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_status_nextTryAt', ['status', 'nextTryAt']),

  wallets: defineTable({
    userId: v.id('users'),
    balanceCents: v.number(),
  }).index('by_user', ['userId']),

  // Never edited or deleted (except by Reset Demo). A correction is a new entry.
  moneyEntries: defineTable({
    kind: moneyEntryKind,
    amountCents: v.number(),
    at: v.number(),
    fromKind: moneySide,
    fromUserId: v.optional(v.id('users')),
    toKind: moneySide,
    toUserId: v.optional(v.id('users')),
    groupId: v.optional(v.id('groups')),
    // The round the money belongs to. On a debt repayment, the round whose pot
    // repaid it; its groupId is always the debt's own group.
    roundId: v.optional(v.id('rounds')),
    autopay: v.optional(v.boolean()),
    debtId: v.optional(v.id('debts')),
    cardPaymentId: v.optional(v.id('cardPayments')),
    transferId: v.optional(v.id('transfers')),
  })
    .index('by_fromUser', ['fromUserId', 'at'])
    .index('by_toUser', ['toUserId', 'at'])
    .index('by_group', ['groupId', 'at'])
    .index('by_debt', ['debtId', 'at']),

  // Never edited. Owed or Repaid, and the repaid time, come from the
  // debt's repayment entries in moneyEntries.
  debts: defineTable({
    debtorId: v.id('users'),
    creditorId: v.id('users'),
    groupId: v.id('groups'),
    roundId: v.id('rounds'),
    contributionId: v.id('contributions'),
    amountCents: v.number(),
    recordedAt: v.number(),
  })
    .index('by_debtor', ['debtorId', 'recordedAt'])
    .index('by_creditor', ['creditorId', 'recordedAt'])
    .index('by_group', ['groupId']),

  // Events that aren't money. Never edited.
  groupHistory: defineTable({
    groupId: v.id('groups'),
    kind: v.union(v.literal('join'), v.literal('start'), v.literal('cancel'), v.literal('announcement')),
    at: v.number(),
    userId: v.optional(v.id('users')),
    roundId: v.optional(v.id('rounds')),
  }).index('by_group', ['groupId', 'at']),

  payoutRequests: defineTable({
    groupId: v.id('groups'),
    roundId: v.id('rounds'),
    requesterId: v.id('users'),
    reason: v.string(),
    state: v.union(
      v.literal('open'),
      v.literal('cancelled'),
      v.literal('approved'),
      v.literal('notApproved'),
    ),
    createdAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index('by_round', ['roundId'])
    .index('by_group', ['groupId']),

  // Keeps the voter so a member can change their vote. Screens show totals only.
  votes: defineTable({
    requestId: v.id('payoutRequests'),
    voterId: v.id('users'),
    vote: v.union(v.literal('yes'), v.literal('no')),
    at: v.number(),
  })
    .index('by_request', ['requestId'])
    .index('by_request_voter', ['requestId', 'voterId']),

  // The text is built on screen from kind and params, so it's translated.
  notifications: defineTable({
    userId: v.id('users'),
    kind: notificationKind,
    params: v.record(v.string(), v.union(v.string(), v.number())),
    at: v.number(),
    readAt: v.optional(v.number()),
  })
    .index('by_user', ['userId', 'at'])
    .index('by_user_readAt', ['userId', 'readAt']),

  // SR6 (Announcement Room): chat, emoji bursts and "joined" lines. Deleted
  // when the room closes. A joined line has no text.
  roomMessages: defineTable({
    groupId: v.id('groups'),
    roundId: v.id('rounds'),
    userId: v.id('users'),
    kind: v.union(v.literal('chat'), v.literal('emoji'), v.literal('joined')),
    text: v.string(),
    at: v.number(),
  })
    .index('by_round', ['roundId', 'at'])
    .index('by_round_user_kind', ['roundId', 'userId', 'kind', 'at']),

  // Stripe webhook event IDs already processed, so duplicates are ignored.
  stripeEvents: defineTable({
    eventId: v.string(),
  }).index('by_eventId', ['eventId']),

  // At most one row: the scheduled job waiting for the next event, or the
  // payout deadline's card check while it runs. runAt is real server time.
  // Kept apart from appClock, which every screen reads.
  scheduledJob: defineTable({
    jobId: v.id('_scheduled_functions'),
    runAt: v.number(),
    // The payout deadline (its dueAt) whose card payments are being checked.
    cardCheckFor: v.optional(v.number()),
  }),

  // One row: MoneyPot's clock and demo settings.
  appClock: defineTable({
    offsetMs: v.number(),
    // The app-wide payout deadline clock time in Mountain Time, as minutes
    // after midnight. 705 is 11:45 AM. Reset Demo sets it to T's clock time.
    deadlineMinuteOfDay: v.number(),
    lastResetAt: v.optional(v.number()),
    tAt: v.optional(v.number()),
    seedChargeId: v.optional(v.string()),
  }),
})
