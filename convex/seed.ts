import { v } from 'convex/values'
import type { Id, TableNames } from './_generated/dataModel'
import { internalMutation, type MutationCtx } from './_generated/server'
import { runEventsUpTo } from './lib/events'
import { makeInviteCode } from './lib/inviteCode'
import { closeRoom } from './lib/rooms'
import { openRound } from './lib/rounds'
import { CASEY_NAME, SEED_ACCOUNTS } from './lib/seedAccounts'
import { scheduleNextEvent } from './lib/schedule'
import {
  DAY_MS,
  MINUTE_MS,
  addDays,
  addMonths,
  mountainDate,
  mountainMinuteOfDay,
  mountainToMs,
  payoutDueAt,
} from './lib/time'

const CONTRIBUTION_CENTS = 5_000
const FAMILY_SAVINGS = 'Family Savings'
const BEN_REQUEST_REASON = 'Car repair before winter'
const WALLETS = { ava: 0, ben: 15_000, casey: 10_000 }

// Every table Reset Demo clears. Not cleared: users and Convex Auth tables
// (handled account by account), appClock and scheduledJob (rewritten) and stripeEvents
// (webhook IDs already processed, kept so old events stay ignored).
const APP_TABLES: TableNames[] = [
  'savedCards',
  'groups',
  'memberships',
  'pendingInvites',
  'rounds',
  'contributions',
  'securityDeposits',
  'cardPayments',
  'transfers',
  'wallets',
  'moneyEntries',
  'debts',
  'groupHistory',
  'payoutRequests',
  'votes',
  'notifications',
  'roomMessages',
]

const seedCard = v.object({
  stripePaymentMethodId: v.string(),
  brand: v.string(),
  last4: v.string(),
})
const seedPerson = v.object({
  userId: v.id('users'),
  stripeCustomerId: v.string(),
  card: seedCard,
})

/**
 * Re-seeds everything in one all-or-nothing step: deletes the app data and
 * every account that isn't Ava, Ben or Casey, sets the clock offset to zero
 * and the payout deadline clock time to T's, then writes the seed.
 * Called by Reset Demo after the Stripe calls.
 */
export const reseed = internalMutation({
  args: {
    minutes: v.number(),
    ava: seedPerson,
    ben: seedPerson,
    seedChargeId: v.string(),
  },
  returns: v.object({ tAt: v.number() }),
  handler: async (ctx, args) => {
    // The offset becomes zero, so MoneyPot's now is the server clock.
    const now = Date.now()
    // T: the chosen minutes ahead, rounded to the nearest whole minute.
    const tAt = Math.round((now + args.minutes * MINUTE_MS) / MINUTE_MS) * MINUTE_MS
    const deadlineMinuteOfDay = mountainMinuteOfDay(tAt)

    const caseyId = await ensureCasey(ctx)
    const seeded = new Set<Id<'users'>>([args.ava.userId, args.ben.userId, caseyId])

    // SR6 (Announcement Room): an open room's joined list lives in the
    // presence component, so it's cleared with the room.
    for (const round of await ctx.db.query('rounds').collect()) {
      if (round.roomClosesAt !== undefined) await closeRoom(ctx, round._id)
    }
    for (const table of APP_TABLES) {
      for (const doc of await ctx.db.query(table).collect()) {
        await ctx.db.delete(table, doc._id)
      }
    }
    await deleteOtherAccounts(ctx, seeded)

    // Seeded users go back to their seed values.
    await ctx.db.patch('users', args.ava.userId, {
      ...SEED_ACCOUNTS.ava,
      isAdmin: true,
      seedKey: 'ava',
      language: undefined,
      pictureId: undefined,
      tourPending: undefined,
      stripeCustomerId: args.ava.stripeCustomerId,
    })
    await ctx.db.patch('users', args.ben.userId, {
      ...SEED_ACCOUNTS.ben,
      isAdmin: undefined,
      seedKey: 'ben',
      language: undefined,
      pictureId: undefined,
      tourPending: undefined,
      stripeCustomerId: args.ben.stripeCustomerId,
    })
    for (const person of [args.ava, args.ben]) {
      await ctx.db.insert('savedCards', { userId: person.userId, ...person.card })
    }

    const clock = await ctx.db.query('appClock').first()
    const clockFields = {
      offsetMs: 0,
      deadlineMinuteOfDay,
      lastResetAt: now,
      tAt,
      seedChargeId: args.seedChargeId,
    }
    if (clock === null) await ctx.db.insert('appClock', clockFields)
    else await ctx.db.replace('appClock', clock._id, clockFields)

    await writeFamilySavings(ctx, {
      ava: args.ava.userId,
      ben: args.ben.userId,
      casey: caseyId,
      now,
      deadlineMinuteOfDay,
    })
    // Events due before T run now, then the job waits for the next one. This
    // also cancels the job left from before the reset.
    await runEventsUpTo(ctx, tAt)
    await scheduleNextEvent(ctx)
    return { tAt }
  },
})

async function ensureCasey(ctx: MutationCtx): Promise<Id<'users'>> {
  const casey = await ctx.db
    .query('users')
    .withIndex('by_seedKey', (q) => q.eq('seedKey', 'casey'))
    .first()
  // Casey is a seeded member only: no email and no login.
  const fields = { name: CASEY_NAME, seedKey: 'casey' as const, language: undefined, pictureId: undefined }
  if (casey === null) return await ctx.db.insert('users', fields)
  await ctx.db.patch('users', casey._id, fields)
  return casey._id
}

// Deletes every account except the seeded ones, with its Convex Auth rows
// and profile picture.
async function deleteOtherAccounts(ctx: MutationCtx, keep: Set<Id<'users'>>) {
  const deletedSessions = new Set<Id<'authSessions'>>()
  for (const user of await ctx.db.query('users').collect()) {
    if (keep.has(user._id)) continue
    const accounts = await ctx.db
      .query('authAccounts')
      .withIndex('userIdAndProvider', (q) => q.eq('userId', user._id))
      .collect()
    for (const account of accounts) {
      const codes = await ctx.db
        .query('authVerificationCodes')
        .withIndex('accountId', (q) => q.eq('accountId', account._id))
        .collect()
      for (const code of codes) await ctx.db.delete('authVerificationCodes', code._id)
      await ctx.db.delete('authAccounts', account._id)
    }
    const sessions = await ctx.db
      .query('authSessions')
      .withIndex('userId', (q) => q.eq('userId', user._id))
      .collect()
    for (const session of sessions) {
      const tokens = await ctx.db
        .query('authRefreshTokens')
        .withIndex('sessionId', (q) => q.eq('sessionId', session._id))
        .collect()
      for (const token of tokens) await ctx.db.delete('authRefreshTokens', token._id)
      deletedSessions.add(session._id)
      await ctx.db.delete('authSessions', session._id)
    }
    if (user.pictureId !== undefined) await ctx.storage.delete(user.pictureId)
    await ctx.db.delete('users', user._id)
  }
  for (const verifier of await ctx.db.query('authVerifiers').collect()) {
    if (verifier.sessionId !== undefined && deletedSessions.has(verifier.sessionId)) {
      await ctx.db.delete('authVerifiers', verifier._id)
    }
  }
  for (const limit of await ctx.db.query('authRateLimits').collect()) {
    await ctx.db.delete('authRateLimits', limit._id)
  }
}

/**
 * Family Savings as the SRS Demo describes it on Day 0: monthly, $50, Ava
 * (organizer), Ben and Casey. It started 2 calendar months before Day 7, so
 * round 2 is due on Day 7 at T. Round 1 is done: Ava's miss was covered by
 * her security deposit (now Used) and Casey received the $150 pot.
 */
async function writeFamilySavings(
  ctx: MutationCtx,
  s: {
    ava: Id<'users'>
    ben: Id<'users'>
    casey: Id<'users'>
    now: number
    deadlineMinuteOfDay: number
  },
) {
  const { ava, ben, casey, now, deadlineMinuteOfDay } = s
  const day7 = addDays(mountainDate(now), 7)
  const startedAt = mountainToMs(addMonths(day7, -2), deadlineMinuteOfDay)
  const createdAt = startedAt - 2 * DAY_MS
  const joinedAt = { ava: createdAt, ben: startedAt - DAY_MS, casey: startedAt }
  const dueAt = (round: number) => payoutDueAt(startedAt, 'monthly', round, deadlineMinuteOfDay)
  const round1DueAt = dueAt(1)

  const groupId = await ctx.db.insert('groups', {
    name: FAMILY_SAVINGS,
    contributionCents: CONTRIBUTION_CENTS,
    frequency: 'monthly',
    memberCount: 3,
    organizerId: ava,
    status: 'active',
    inviteCode: await makeInviteCode(ctx),
    createdAt,
    startedAt,
    cancelsAt: createdAt + 14 * DAY_MS,
    balanceCents: 0,
  })

  // Joining: each member paid a $50 security deposit by card.
  const depositIds: Partial<Record<'ava' | 'ben' | 'casey', Id<'securityDeposits'>>> = {}
  for (const [key, userId] of [
    ['ava', ava],
    ['ben', ben],
    ['casey', casey],
  ] as const) {
    const at = joinedAt[key]
    await ctx.db.insert('memberships', {
      groupId,
      userId,
      joinedAt: at,
      autopayOn: key === 'casey',
      autopaySource: key === 'casey' ? 'wallet' : undefined,
    })
    depositIds[key] = await ctx.db.insert('securityDeposits', {
      groupId,
      userId,
      amountCents: CONTRIBUTION_CENTS,
      state: 'unused',
      source: 'card',
      paidAt: at,
    })
    await ctx.db.insert('moneyEntries', {
      kind: 'securityDeposit',
      amountCents: CONTRIBUTION_CENTS,
      at,
      fromKind: 'card',
      fromUserId: userId,
      toKind: 'securityDeposit',
      toUserId: userId,
      groupId,
    })
    await ctx.db.insert('groupHistory', { groupId, kind: 'join', at, userId })
  }
  // Casey filled the group, so it started automatically.
  await ctx.db.insert('groupHistory', { groupId, kind: 'start', at: startedAt })

  const roundIds: Id<'rounds'>[] = []
  for (const number of [1, 2, 3]) {
    roundIds.push(await ctx.db.insert('rounds', { groupId, number, dueAt: dueAt(number) }))
  }
  const [round1, round2] = roundIds

  // Round 1: Ben and Casey paid by card; Ava missed and her security
  // deposit covered it.
  for (const [userId, daysBefore] of [
    [ben, 3],
    [casey, 2],
  ] as const) {
    const paidAt = round1DueAt - daysBefore * DAY_MS
    await ctx.db.insert('contributions', {
      roundId: round1,
      groupId,
      userId,
      status: 'paid',
      coveredByDeposit: false,
      paidAt,
      source: 'card',
      autopay: false,
    })
    await ctx.db.insert('moneyEntries', {
      kind: 'contribution',
      amountCents: CONTRIBUTION_CENTS,
      at: paidAt,
      fromKind: 'card',
      fromUserId: userId,
      toKind: 'group',
      groupId,
      roundId: round1,
    })
  }
  const avaRound1 = await ctx.db.insert('contributions', {
    roundId: round1,
    groupId,
    userId: ava,
    status: 'missed',
    coveredByDeposit: true,
  })
  await ctx.db.patch('securityDeposits', depositIds.ava!, {
    state: 'used',
    usedForContributionId: avaRound1,
  })
  await ctx.db.insert('moneyEntries', {
    kind: 'contributionFromDeposit',
    amountCents: CONTRIBUTION_CENTS,
    at: round1DueAt,
    fromKind: 'securityDeposit',
    fromUserId: ava,
    toKind: 'group',
    groupId,
    roundId: round1,
  })

  // Round 1 payout: the random draw picked Casey; the $150 pot went to her wallet.
  const potCents = 3 * CONTRIBUTION_CENTS
  await ctx.db.patch('rounds', round1, {
    processedAt: round1DueAt,
    recipientId: casey,
    potCents,
    chosenBy: 'draw',
  })
  await ctx.db.insert('moneyEntries', {
    kind: 'pot',
    amountCents: potCents,
    at: round1DueAt,
    fromKind: 'group',
    toKind: 'wallet',
    toUserId: casey,
    groupId,
    roundId: round1,
  })
  await ctx.db.insert('groupHistory', {
    groupId,
    kind: 'announcement',
    at: round1DueAt,
    userId: casey,
    roundId: round1,
  })

  // Round 2 is the current round: everyone is Unpaid.
  await openRound(ctx, round2, [ava, ben, casey])

  // Ben's open payout request for round 2, made earlier on Day 0, with Casey's yes vote.
  const requestId = await ctx.db.insert('payoutRequests', {
    groupId,
    roundId: round2,
    requesterId: ben,
    reason: BEN_REQUEST_REASON,
    state: 'open',
    createdAt: now - 60 * MINUTE_MS,
  })
  await ctx.db.insert('votes', { requestId, voterId: casey, vote: 'yes', at: now - 30 * MINUTE_MS })

  // Wallets. Each one adds up from its entries: Ben's starting balance is
  // +$150; Casey's is −$50 after her +$150 pot.
  await ctx.db.insert('wallets', { userId: ava, balanceCents: WALLETS.ava })
  await ctx.db.insert('wallets', { userId: ben, balanceCents: WALLETS.ben })
  await ctx.db.insert('wallets', { userId: casey, balanceCents: WALLETS.casey })
  await ctx.db.insert('moneyEntries', {
    kind: 'startingBalance',
    amountCents: WALLETS.ben,
    at: now,
    fromKind: 'seed',
    toKind: 'wallet',
    toUserId: ben,
  })
  await ctx.db.insert('moneyEntries', {
    kind: 'startingBalance',
    amountCents: potCents - WALLETS.casey,
    at: now,
    fromKind: 'wallet',
    fromUserId: casey,
    toKind: 'seed',
  })
}
