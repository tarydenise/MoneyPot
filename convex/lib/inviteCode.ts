import type { MutationCtx } from '../_generated/server'

// No 0/O or 1/I/L, so a code read aloud or retyped isn't mistaken.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const LENGTH = 6

/** A new invite code that no other group uses. */
export async function makeInviteCode(ctx: MutationCtx): Promise<string> {
  for (;;) {
    let code = ''
    for (let i = 0; i < LENGTH; i++) {
      code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
    }
    const taken = await ctx.db
      .query('groups')
      .withIndex('by_inviteCode', (q) => q.eq('inviteCode', code))
      .first()
    if (taken === null) return code
  }
}
