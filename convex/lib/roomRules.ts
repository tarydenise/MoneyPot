// SR6 (Announcement Room): the chat and burst rules. Used by the server and by
// the room screen, so this file imports no Convex code.

export const CHAT_MAX = 200
// The five bursts, in the order the room shows them (Figure 15).
export const BURSTS = ['🎉', '👏', '🙌', '💛', '🔥'] as const
// A member can send one burst a second.
export const BURST_GAP_MS = 1_000
