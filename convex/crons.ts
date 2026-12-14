import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()

crons.interval('safety check', { minutes: 1 }, internal.events.safetyCheck, {})

export default crons
