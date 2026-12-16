// SR3 (Onboarding Tour), the parts the server decides (SRS Section 4 Testing):
// the tour launches right after sign-up, and not on later logins. Skip, the
// steps and "Take the Tour" are in the browser and are checked by hand.
import { convexTest, type TestConvex } from 'convex-test'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const SELA = { name: 'Sela', email: 'sela@example.com', password: 'moneypot' }

// Signing up issues a login token, so Convex Auth needs a signing key. The
// test makes a throwaway one; real keys live only in Convex env variables.
beforeEach(async () => {
  const keys = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey))
  const base64 = btoa(String.fromCharCode(...pkcs8))
  vi.stubEnv('JWT_PRIVATE_KEY', `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----`)
  vi.stubEnv('CONVEX_SITE_URL', 'https://test.example')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

type T = TestConvex<typeof schema>

const signUp = (t: T) => t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signUp', ...SELA } })
const logIn = (t: T) =>
  t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signIn', email: SELA.email, password: SELA.password } })

/** Sela, logged in on her newest session (a browser). */
async function sela(t: T) {
  const { userId, sessionId } = await t.run(async (ctx) => {
    const user = (await ctx.db.query('users').collect()).find((u) => u.email === SELA.email)!
    const sessions = await ctx.db
      .query('authSessions')
      .withIndex('userId', (q) => q.eq('userId', user._id))
      .collect()
    return { userId: user._id, sessionId: sessions[sessions.length - 1]._id as Id<'authSessions'> }
  })
  return t.withIdentity({ subject: `${userId}|${sessionId}` })
}

test('sign-up sets the tour to launch', async () => {
  const t = convexTest(schema, modules)
  await signUp(t)
  const me = await (await sela(t)).query(api.users.me)
  expect(me).toMatchObject({ name: 'Sela', walletCents: 0, tourPending: true })
})

test('the tour launches once, even with two tabs open', async () => {
  const t = convexTest(schema, modules)
  await signUp(t)
  const tab = await sela(t)
  expect(await tab.mutation(api.users.claimTour)).toBe(true)
  // The second tab (or a refresh) finds nothing to launch.
  expect(await tab.mutation(api.users.claimTour)).toBe(false)
  expect((await tab.query(api.users.me))!.tourPending).toBe(false)
})

test('a later login, on this browser or another, does not launch the tour', async () => {
  const t = convexTest(schema, modules)
  await signUp(t)
  expect(await (await sela(t)).mutation(api.users.claimTour)).toBe(true)

  await logIn(t)
  const later = await sela(t)
  expect((await later.query(api.users.me))!.tourPending).toBe(false)
  expect(await later.mutation(api.users.claimTour)).toBe(false)
})

test('claimTour is refused when logged out', async () => {
  const t = convexTest(schema, modules)
  await expect(t.mutation(api.users.claimTour)).rejects.toThrow(/NOT_SIGNED_IN/)
})
