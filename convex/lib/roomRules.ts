// SR6 (Announcement Room): the chat and burst rules. Used by the server and by
// the room screen, so this file imports no Convex code.

export const CHAT_MAX = 200
// The five bursts, in the order the room shows them (Figure 15).
export const BURSTS = ['🎉', '👏', '🙌', '💛', '🔥'] as const
// Members tap bursts as fast as they like. The server quietly drops any over
// 5 a second per member, with no message.
export const BURSTS_PER_SECOND = 5
