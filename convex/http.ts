import { httpRouter } from 'convex/server'
import { internal } from './_generated/api'
import { httpAction } from './_generated/server'
import { auth } from './auth'

const http = httpRouter()

auth.addHttpRoutes(http)

// Stripe's payment results. The signature is checked against the raw body.
http.route({
  path: '/stripe/webhook',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const valid = await ctx.runAction(internal.paymentsActions.handleWebhook, {
      body: await request.text(),
      signature: request.headers.get('stripe-signature') ?? '',
    })
    return new Response(null, { status: valid ? 200 : 400 })
  }),
})

export default http
