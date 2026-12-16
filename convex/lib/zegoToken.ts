// SR6 (Announcement Room) video: a ZEGOCLOUD token04, built with Web Crypto
// (no package). It follows ZEGOCLOUD's own generator (zego_server_assistant,
// token04): AES-256-GCM with a 12-byte random nonce. The server secret is the
// key and never leaves Convex.

export type Token04Input = {
  appId: number
  /** The 32-character ZEGOCLOUD server secret. */
  secret: string
  userId: string
  /** The only room the token admits (enforced when room privilege authentication is on in the ZEGOCLOUD console). */
  roomId: string
  /** How long the token lasts, in seconds. */
  seconds: number
  /** The real time now, in ms. ZEGOCLOUD checks expiry against real time. */
  now: number
}

const GCM_MODE = 1

/** Builds "04" + base64(expire, nonce length, nonce, cipher length, cipher and tag, mode). */
export async function buildToken04({ appId, secret, userId, roomId, seconds, now }: Token04Input): Promise<string> {
  if (secret.length !== 32) throw new Error('The ZEGOCLOUD server secret must be 32 characters.')
  if (!Number.isInteger(seconds) || seconds <= 0) throw new Error('A token must last at least 1 second.')
  const ctime = Math.floor(now / 1000)
  const expire = ctime + seconds
  const plain = JSON.stringify({
    app_id: appId,
    user_id: userId,
    nonce: crypto.getRandomValues(new Int32Array(1))[0],
    ctime,
    expire,
    // 1 = log in to the room, 2 = publish streams; both only in this room.
    payload: JSON.stringify({ room_id: roomId, privilege: { 1: 1, 2: 1 }, stream_id_list: null }),
  })

  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'AES-GCM', false, ['encrypt'])
  // Web Crypto appends the 16-byte tag to the cipher text, as Node's generator does.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new TextEncoder().encode(plain)))

  const bytes = new Uint8Array(8 + 2 + nonce.length + 2 + cipher.length + 1)
  const view = new DataView(bytes.buffer)
  let at = 0
  view.setBigInt64(at, BigInt(expire))
  at += 8
  view.setUint16(at, nonce.length)
  at += 2
  bytes.set(nonce, at)
  at += nonce.length
  view.setUint16(at, cipher.length)
  at += 2
  bytes.set(cipher, at)
  at += cipher.length
  bytes[at] = GCM_MODE
  return '04' + toBase64(bytes)
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}
