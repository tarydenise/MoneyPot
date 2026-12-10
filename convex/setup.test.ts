// Setup check only, not a requirement test: convex-test loads the schema
// and the functions, and an empty database has no users.
import { convexTest } from 'convex-test'
import { expect, test } from 'vitest'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

test('convex-test runs against the schema', async () => {
  const t = convexTest(schema, modules)
  const users = await t.run(async (ctx) => ctx.db.query('users').collect())
  expect(users).toEqual([])
})
