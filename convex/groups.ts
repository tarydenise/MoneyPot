import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel'
import { mutation, query, type QueryCtx } from './_generated/server'
import { getNow } from './lib/clock'
import { requireUser } from './lib/currentUser'
import { checkCanCreate, countsTowardLimit, createGroup, getMembership, getMemberships } from './lib/groups'
import { depositState, frequency, groupDetails, groupStatus, moneyEntryKind } from './schema'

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

// The current round is the lowest-numbered round not yet processed.
async function currentRound(ctx: QueryCtx, groupId: Id<'groups'>) {
  return await ctx.db
    .query('rounds')
    .withIndex('by_group_number', (q) => q.eq('groupId', groupId))
    .filter((q) => q.eq(q.field('processedAt'), undefined))
    .first()
}

const nextPayout = v.union(v.null(), v.object({ round: v.number(), dueAt: v.number() }))

async function getNextPayout(ctx: QueryCtx, group: Doc<'groups'>) {
  if (group.status !== 'active') return null
  const round = await currentRound(ctx, group._id)
  return round && { round: round.number, dueAt: round.dueAt }
}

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
        nextPayout: await getNextPayout(ctx, group),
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
      isOrganizer: v.boolean(),
      // Only while Joining, when the code works.
      inviteCode: v.union(v.string(), v.null()),
      cancelsAt: v.number(),
      nextPayout,
      members: v.array(v.object({ id: v.id('users'), name: v.string(), isOrganizer: v.boolean() })),
      myDeposit: v.union(v.null(), v.object({ amountCents: v.number(), state: depositState })),
      ledger: v.array(
        v.object({
          id: v.id('moneyEntries'),
          kind: moneyEntryKind,
          amountCents: v.number(),
          paidOut: v.boolean(),
          at: v.number(),
          name: v.string(),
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
    if (group === null || (await getMembership(ctx, groupId, userId)) === null) return null

    const names = new Map<Id<'users'>, string>()
    const nameOf = async (id: Id<'users'> | undefined) => {
      if (id === undefined) return ''
      if (!names.has(id)) names.set(id, (await ctx.db.get('users', id))?.name ?? '')
      return names.get(id)!
    }

    const members = []
    for (const member of await getMemberships(ctx, groupId)) {
      members.push({
        id: member.userId,
        name: await nameOf(member.userId),
        isOrganizer: member.userId === group.organizerId,
      })
    }
    const deposit = await ctx.db
      .query('securityDeposits')
      .withIndex('by_group_user', (q) => q.eq('groupId', groupId).eq('userId', userId))
      .unique()

    const ledger = []
    const entries = await ctx.db
      .query('moneyEntries')
      .withIndex('by_group', (q) => q.eq('groupId', groupId))
      .order('desc')
      .collect()
    for (const entry of entries) {
      const paidOut = PAID_OUT.has(entry.kind)
      ledger.push({
        id: entry._id,
        kind: entry.kind,
        amountCents: entry.amountCents,
        paidOut,
        at: entry.at,
        name: await nameOf(paidOut ? entry.toUserId : entry.fromUserId),
      })
    }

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
      isOrganizer: group.organizerId === userId,
      inviteCode: group.status === 'joining' ? group.inviteCode : null,
      cancelsAt: group.cancelsAt,
      nextPayout: await getNextPayout(ctx, group),
      members,
      myDeposit: deposit && { amountCents: deposit.amountCents, state: deposit.state },
      ledger,
      history,
    }
  },
})
