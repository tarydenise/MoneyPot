import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError, v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel'
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { getNow } from './lib/clock'
import { goalOf, goalsOpen, goalValue } from './lib/goals'
import { requireUser } from './lib/currentUser'
import {
  cancelGroup,
  checkCanCreate,
  countsTowardLimit,
  createGroup,
  getMembership,
  getMemberships,
  startGroup,
} from './lib/groups'
import { MEMBERS_MIN } from './lib/groupRules'
import { eligibleIds, openRequestOf, voteTotals } from './lib/payoutRequests'
import { openRoomOf } from './lib/rooms'
import { currentRound } from './lib/rounds'
import { requestCutoffAt, roomClosesAt, roomOpensAt } from './lib/time'
import { scheduleNextEvent } from './lib/schedule'
import { autopaySource, contributionStatus, depositState, frequency, groupDetails, groupStatus, moneyEntryKind } from './schema'

/** Create group, with the security deposit paid from the wallet. */
export const createWithWallet = mutation({
  args: { details: groupDetails },
  returns: v.id('groups'),
  handler: async (ctx, { details }) => {
    const user = await requireUser(ctx)
    await checkCanCreate(ctx, user._id, details)
    return await createGroup(ctx, user._id, details, { source: 'wallet' }, await getNow(ctx))
  },
})

// Organizer Settings work only for the organizer, while the group is Joining.
async function requireJoiningOrganizer(ctx: MutationCtx, groupId: Id<'groups'>) {
  const user = await requireUser(ctx)
  const group = await ctx.db.get('groups', groupId)
  if (group === null || group.organizerId !== user._id) throw new ConvexError({ code: 'NOT_ORGANIZER' })
  if (group.status !== 'joining') throw new ConvexError({ code: 'GROUP_NOT_JOINING' })
}

/** Close joining: starts the group now with the members it has, at least 2. */
export const closeJoining = mutation({
  args: { groupId: v.id('groups') },
  returns: v.null(),
  handler: async (ctx, { groupId }) => {
    await requireJoiningOrganizer(ctx, groupId)
    const members = await getMemberships(ctx, groupId)
    if (members.length < MEMBERS_MIN) throw new ConvexError({ code: 'NOT_ENOUGH_MEMBERS' })
    await startGroup(ctx, groupId, await getNow(ctx))
    return null
  },
})

/** Cancel group: refunds every security deposit to the members' wallets. */
export const cancel = mutation({
  args: { groupId: v.id('groups') },
  returns: v.null(),
  handler: async (ctx, { groupId }) => {
    await requireJoiningOrganizer(ctx, groupId)
    await cancelGroup(ctx, groupId, await getNow(ctx))
    await scheduleNextEvent(ctx)
    return null
  },
})

const nextPayout = v.union(v.null(), v.object({ round: v.number(), dueAt: v.number() }))

const activeRound = async (ctx: QueryCtx, group: Doc<'groups'>) =>
  group.status === 'active' ? await currentRound(ctx, group._id) : null

const toNextPayout = (round: Doc<'rounds'> | null) => round && { round: round.number, dueAt: round.dueAt }

const AVATARS_SHOWN = 4

/** My groups on the dashboard, newest first. */
export const listMine = query({
  args: {},
  returns: v.object({
    // Groups that count toward the 5-group limit.
    openCount: v.number(),
    groups: v.array(
      v.object({
        id: v.id('groups'),
        name: v.string(),
        status: groupStatus,
        contributionCents: v.number(),
        frequency,
        memberCount: v.number(),
        joinedCount: v.number(),
        memberNames: v.array(v.string()),
        isOrganizer: v.boolean(),
        cancelsAt: v.number(),
        nextPayout,
        // The caller's own contribution for the current round.
        myContribution: v.union(v.null(), v.object({ id: v.id('contributions'), status: contributionStatus })),
      }),
    ),
  }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (userId === null) return { openCount: 0, groups: [] }
    const mine = await ctx.db
      .query('memberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .collect()
    let openCount = 0
    const groups = []
    for (const { groupId } of mine) {
      const group = await ctx.db.get('groups', groupId)
      if (group === null) continue
      if (countsTowardLimit(group)) openCount++
      const members = await getMemberships(ctx, groupId)
      const memberNames = []
      for (const member of members.slice(0, AVATARS_SHOWN)) {
        memberNames.push((await ctx.db.get('users', member.userId))?.name ?? '')
      }
      const round = await activeRound(ctx, group)
      const contribution =
        round &&
        (await ctx.db
          .query('contributions')
          .withIndex('by_round_user', (q) => q.eq('roundId', round._id).eq('userId', userId))
          .unique())
      groups.push({
        id: group._id,
        name: group.name,
        status: group.status,
        contributionCents: group.contributionCents,
        frequency: group.frequency,
        memberCount: group.memberCount,
        joinedCount: members.length,
        memberNames,
        isOrganizer: group.organizerId === userId,
        cancelsAt: group.cancelsAt,
        nextPayout: toNextPayout(round),
        myContribution: contribution && { id: contribution._id, status: contribution.status },
      })
    }
    return { openCount, groups }
  },
})

// In the group ledger, pots and money going back belong to the member who
// receives them. Every other entry belongs to the member who pays.
const PAID_OUT = new Set<Doc<'moneyEntries'>['kind']>(['pot', 'refund', 'returnedDeposit'])

/**
 * The group page, for members only; null for anyone else. The security
 * deposit is the caller's own. The ledger leaves out card or wallet, which
 * only the payer sees.
 */
export const page = query({
  args: { groupId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      id: v.id('groups'),
      name: v.string(),
      status: groupStatus,
      contributionCents: v.number(),
      frequency,
      memberCount: v.number(),
      fullPotCents: v.number(),
      balanceCents: v.number(),
      isOrganizer: v.boolean(),
      // Only while Joining, when the code works.
      inviteCode: v.union(v.string(), v.null()),
      cancelsAt: v.number(),
      nextPayout,
      // The latest announcement: the recipient's name, with no amount.
      lastPayout: v.union(
        v.null(),
        v.object({ roundId: v.id('rounds'), round: v.number(), name: v.string(), at: v.number() }),
      ),
      // That pot, when the caller received it, from their own money entries:
      // what went into their wallet, and what of it then repaid their debts.
      myPot: v.union(v.null(), v.object({ potCents: v.number(), debtsRepaidCents: v.number() })),
      // SR6 (Announcement Room): the open room, otherwise the current round's
      // room still to open. Join Announcement Room shows only while open.
      room: v.union(v.null(), v.object({ open: v.boolean(), opensAt: v.number(), closesAt: v.number() })),
      members: v.array(
        v.object({
          id: v.id('users'),
          name: v.string(),
          isOrganizer: v.boolean(),
          isMe: v.boolean(),
          paidThisRound: v.boolean(),
          receivedPot: v.boolean(),
          // SR5: only members get here, so only members see goals.
          goal: goalValue,
        }),
      ),
      // SR5: the caller can change their goal (Joining or Active), and has
      // received the pot here, so their goal card is offered.
      canEditGoal: v.boolean(),
      goalCardOffered: v.boolean(),
      // The caller's own, by round. No one else sees who missed a round.
      myContributions: v.array(
        v.object({
          id: v.id('contributions'),
          round: v.number(),
          status: contributionStatus,
          coveredByDeposit: v.boolean(),
        }),
      ),
      myDeposit: v.union(v.null(), v.object({ amountCents: v.number(), state: depositState })),
      // SR1 (Autopay): the caller's own setting, and the saved cards it can use.
      myAutopay: v.object({
        on: v.boolean(),
        source: v.union(autopaySource, v.null()),
        cardId: v.union(v.id('savedCards'), v.null()),
      }),
      savedCards: v.array(v.object({ id: v.id('savedCards'), brand: v.string(), last4: v.string() })),
      // SR2 (Payout Requests): the current round's Open request, otherwise the
      // last payout's decided one. Vote totals only, plus the caller's own vote.
      payoutRequest: v.union(
        v.null(),
        v.object({
          id: v.id('payoutRequests'),
          requesterName: v.string(),
          reason: v.string(),
          state: v.union(v.literal('open'), v.literal('approved'), v.literal('notApproved')),
          yes: v.number(),
          no: v.number(),
          myVote: v.union(v.literal('yes'), v.literal('no'), v.null()),
          isMine: v.boolean(),
          closesAt: v.number(),
        }),
      ),
      // While Active: when new requests close, and why the caller can't request.
      canRequest: v.union(
        v.null(),
        v.object({
          cutoffAt: v.number(),
          blocked: v.union(v.null(), v.literal('received'), v.literal('closed'), v.literal('oneLeft')),
        }),
      ),
      ledger: v.array(
        v.object({
          id: v.id('moneyEntries'),
          kind: moneyEntryKind,
          amountCents: v.number(),
          paidOut: v.boolean(),
          at: v.number(),
          name: v.string(),
          // The creditor of a debt repayment.
          toName: v.union(v.string(), v.null()),
          // The round a contribution was for.
          round: v.union(v.number(), v.null()),
          autopay: v.boolean(),
        }),
      ),
      history: v.array(
        v.object({
          id: v.id('groupHistory'),
          kind: v.union(v.literal('join'), v.literal('start'), v.literal('cancel'), v.literal('announcement')),
          at: v.number(),
          name: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    const groupId = ctx.db.normalizeId('groups', args.groupId)
    if (userId === null || groupId === null) return null
    const group = await ctx.db.get('groups', groupId)
    const membership = await getMembership(ctx, groupId, userId)
    if (group === null || membership === null) return null

    const names = new Map<Id<'users'>, string>()
    const nameOf = async (id: Id<'users'> | undefined) => {
      if (id === undefined) return ''
      if (!names.has(id)) names.set(id, (await ctx.db.get('users', id))?.name ?? '')
      return names.get(id)!
    }

    const round = await activeRound(ctx, group)
    const paid = new Set<Id<'users'>>()
    if (round !== null) {
      const contributions = await ctx.db
        .query('contributions')
        .withIndex('by_round', (q) => q.eq('roundId', round._id))
        .collect()
      for (const c of contributions) if (c.status === 'paid') paid.add(c.userId)
    }
    const received = new Set<Id<'users'>>()
    const myContributions = []
    const rounds = await ctx.db
      .query('rounds')
      .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
      .collect()
    let last: Doc<'rounds'> | null = null
    for (const round of rounds) {
      const { _id, number, recipientId } = round
      if (round.processedAt !== undefined) last = round
      if (recipientId !== undefined) received.add(recipientId)
      const mine = await ctx.db
        .query('contributions')
        .withIndex('by_round_user', (q) => q.eq('roundId', _id).eq('userId', userId))
        .unique()
      if (mine !== null) {
        myContributions.push({
          id: mine._id,
          round: number,
          status: mine.status,
          coveredByDeposit: mine.coveredByDeposit,
        })
      }
    }

    const members = []
    for (const member of await getMemberships(ctx, groupId)) {
      members.push({
        id: member.userId,
        name: await nameOf(member.userId),
        isOrganizer: member.userId === group.organizerId,
        isMe: member.userId === userId,
        paidThisRound: paid.has(member.userId),
        receivedPot: received.has(member.userId),
        goal: goalOf(member),
      })
    }
    const deposit = await ctx.db
      .query('securityDeposits')
      .withIndex('by_group_user', (q) => q.eq('groupId', groupId).eq('userId', userId))
      .unique()

    const roundNumbers = new Map(rounds.map((r) => [r._id, r.number]))
    const ledger = []
    const entries = await ctx.db
      .query('moneyEntries')
      .withIndex('by_group', (q) => q.eq('groupId', groupId))
      .order('desc')
      .collect()
    for (const entry of entries) {
      const paidOut = PAID_OUT.has(entry.kind)
      const isContribution = entry.kind === 'contribution' || entry.kind === 'contributionFromDeposit'
      ledger.push({
        id: entry._id,
        kind: entry.kind,
        amountCents: entry.amountCents,
        paidOut,
        at: entry.at,
        name: await nameOf(paidOut ? entry.toUserId : entry.fromUserId),
        toName: entry.kind === 'debtRepayment' ? await nameOf(entry.toUserId) : null,
        round: isContribution && entry.roundId !== undefined ? roundNumbers.get(entry.roundId)! : null,
        autopay: entry.autopay === true,
      })
    }

    let myPot = null
    const potEntry = entries.find((e) => e.kind === 'pot' && e.roundId === last?._id && e.toUserId === userId)
    if (potEntry !== undefined) {
      const paid = await ctx.db
        .query('moneyEntries')
        .withIndex('by_fromUser', (q) => q.eq('fromUserId', userId).eq('at', potEntry.at))
        .collect()
      const repayments = paid.filter((e) => e.kind === 'debtRepayment' && e.roundId === potEntry.roundId)
      myPot = {
        potCents: potEntry.amountCents,
        debtsRepaidCents: repayments.reduce((sum, e) => sum + e.amountCents, 0),
      }
    }

    // SR2 (Payout Requests)
    const shown =
      (round && (await openRequestOf(ctx, round._id))) ??
      (last &&
        (await ctx.db
          .query('payoutRequests')
          .withIndex('by_round', (q) => q.eq('roundId', last!._id))
          .collect())
          .find((r) => r.state === 'approved' || r.state === 'notApproved')) ??
      null
    let payoutRequest = null
    if (shown !== null && shown.state !== 'cancelled') {
      const myVote = await ctx.db
        .query('votes')
        .withIndex('by_request_voter', (q) => q.eq('requestId', shown._id).eq('voterId', userId))
        .unique()
      payoutRequest = {
        id: shown._id,
        requesterName: await nameOf(shown.requesterId),
        reason: shown.reason,
        state: shown.state,
        ...(await voteTotals(ctx, shown._id)),
        myVote: myVote?.vote ?? null,
        isMine: shown.requesterId === userId,
        closesAt: (await ctx.db.get('rounds', shown.roundId))!.dueAt,
      }
    }
    let canRequest = null
    if (round !== null) {
      const cutoffAt = requestCutoffAt(round.dueAt)
      const eligible = await eligibleIds(ctx, groupId, members.map((m) => m.id))
      canRequest = {
        cutoffAt,
        blocked: !eligible.includes(userId)
          ? ('received' as const)
          : eligible.length < 2
            ? ('oneLeft' as const)
            : (await getNow(ctx)) >= cutoffAt
              ? ('closed' as const)
              : null,
      }
    }

    // SR6 (Announcement Room)
    const now = await getNow(ctx)
    const openRoom = await openRoomOf(ctx, groupId, now)
    const room =
      openRoom !== null
        ? { open: true, opensAt: roomOpensAt(openRoom.dueAt), closesAt: openRoom.roomClosesAt! }
        : round?.roomOpensAt !== undefined
          ? { open: false, opensAt: round.roomOpensAt, closesAt: roomClosesAt(round.dueAt) }
          : null

    const savedCards = await ctx.db
      .query('savedCards')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()

    const history = []
    const events = await ctx.db
      .query('groupHistory')
      .withIndex('by_group', (q) => q.eq('groupId', groupId))
      .order('desc')
      .collect()
    for (const event of events) {
      history.push({ id: event._id, kind: event.kind, at: event.at, name: await nameOf(event.userId) })
    }

    return {
      id: group._id,
      name: group.name,
      status: group.status,
      contributionCents: group.contributionCents,
      frequency: group.frequency,
      memberCount: group.memberCount,
      fullPotCents: group.contributionCents * group.memberCount,
      balanceCents: group.balanceCents,
      isOrganizer: group.organizerId === userId,
      inviteCode: group.status === 'joining' ? group.inviteCode : null,
      cancelsAt: group.cancelsAt,
      nextPayout: toNextPayout(round),
      lastPayout: last && { roundId: last._id, round: last.number, name: await nameOf(last.recipientId), at: last.processedAt! },
      myPot,
      room,
      members,
      canEditGoal: goalsOpen(group),
      goalCardOffered: received.has(userId),
      myContributions,
      myDeposit: deposit && { amountCents: deposit.amountCents, state: deposit.state },
      myAutopay: {
        on: membership.autopayOn,
        source: membership.autopaySource ?? null,
        cardId: membership.autopayCardId ?? null,
      },
      savedCards: savedCards.map((c) => ({ id: c._id, brand: c.brand, last4: c.last4 })),
      payoutRequest,
      canRequest,
      ledger,
      history,
    }
  },
})
