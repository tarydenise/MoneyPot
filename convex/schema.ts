import { authTables } from '@convex-dev/auth/server'
import { defineSchema } from 'convex/server'

// Only the Convex Auth tables for now. The app's own tables come with the
// first build slice (schema, clock, seed and Reset Demo).
export default defineSchema({
  ...authTables,
})
