import presence from '@convex-dev/presence/convex.config.js'
import { defineApp } from 'convex/server'

const app = defineApp()
// SR6 (Announcement Room): the joined list.
app.use(presence)
export default app
