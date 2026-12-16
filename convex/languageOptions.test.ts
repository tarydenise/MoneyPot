// SR4 (Language Options), the parts the server decides (SRS Section 4 Testing):
// the choice is saved to the user and is still set after logging in on
// another browser profile. Every screen in each language, and the browser
// language on first open, are in the browser and are checked by hand.
import { convexTest, type TestConvex } from 'convex-test'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { signUpLanguage } from './auth'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const AVA = { name: 'Ava', email: 'ava@example.com', password: 'moneypot' }

// Logging in issues a token, so Convex Auth needs a throwaway signing key.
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

const signUp = (t: T, language?: string) =>
  t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signUp', ...AVA, ...(language && { language }) } })
const logIn = (t: T) =>
  t.action(api.auth.signIn, { provider: 'password', params: { flow: 'signIn', email: AVA.email, password: AVA.password } })

/** Ava on her newest session: each login is another browser. */
async function newestSession(t: T) {
  const { userId, sessionId } = await t.run(async (ctx) => {
    const user = (await ctx.db.query('users').collect()).find((u) => u.email === AVA.email)!
    const sessions = await ctx.db
      .query('authSessions')
      .withIndex('userId', (q) => q.eq('userId', user._id))
      .collect()
    return { userId: user._id, sessionId: sessions[sessions.length - 1]._id as Id<'authSessions'> }
  })
  return { sessionId, as: t.withIdentity({ subject: `${userId}|${sessionId}` }) }
}

test('a language picked from the globe is saved to the user', async () => {
  const t = convexTest(schema, modules)
  await signUp(t)
  const { as } = await newestSession(t)
  expect((await as.query(api.users.me))?.language).toBeUndefined()

  await as.mutation(api.users.setLanguage, { language: 'to' })
  expect((await as.query(api.users.me))?.language).toBe('to')

  // Ava switches back to English.
  await as.mutation(api.users.setLanguage, { language: 'en' })
  expect((await as.query(api.users.me))?.language).toBe('en')
})

test('the choice is still set after logging in on another browser profile', async () => {
  const t = convexTest(schema, modules)
  await signUp(t)
  const first = await newestSession(t)
  await first.as.mutation(api.users.setLanguage, { language: 'to' })

  await logIn(t)
  const second = await newestSession(t)
  expect(second.sessionId).not.toBe(first.sessionId)
  expect((await second.as.query(api.users.me))?.language).toBe('to')
})

test('the language on screen at sign-up is saved; logging in never changes it', async () => {
  const t = convexTest(schema, modules)
  await signUp(t, 'to')
  expect((await (await newestSession(t)).as.query(api.users.me))?.language).toBe('to')

  await logIn(t)
  expect((await (await newestSession(t)).as.query(api.users.me))?.language).toBe('to')
})

test('sign-up keeps only a language the app offers', () => {
  expect(signUpLanguage('en')).toBe('en')
  expect(signUpLanguage('to')).toBe('to')
  expect(signUpLanguage('fr')).toBeUndefined()
  expect(signUpLanguage('to-TO')).toBeUndefined()
  expect(signUpLanguage(undefined)).toBeUndefined()
})

test('a language the app does not offer is refused', async () => {
  const t = convexTest(schema, modules)
  await signUp(t)
  const { as } = await newestSession(t)
  // @ts-expect-error: only 'en' and 'to' are allowed.
  await expect(as.mutation(api.users.setLanguage, { language: 'fr' })).rejects.toThrow()
  expect((await as.query(api.users.me))?.language).toBeUndefined()
})

test('a logged-out visitor cannot save a language', async () => {
  const t = convexTest(schema, modules)
  await expect(t.mutation(api.users.setLanguage, { language: 'to' })).rejects.toThrow(/NOT_SIGNED_IN/)
})
