// The relay on Vercel. It needs a Redis database: Vercel > Storage > Upstash for Redis.
import { createHandler, readBody } from '../../server/handle.js'
import { redisStore } from '../../server/store.js'

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
const handle = url && token ? createHandler({ store: redisStore({ url, token }) }) : null

export const config = { api: { bodyParser: false } }

export default async function (req, res) {
  res.setHeader('cache-control', 'no-store')
  if (!handle) return res.status(503).json({ error: 'h2h is not open yet. Please try again later.' })
  const { body, error } = req.body === undefined ? await readBody(req) : { body: req.body }
  if (error) return res.status(error[0]).json({ error: error[1] })
  const out = await handle({
    method: req.method,
    action: String(req.query.action),
    authorization: req.headers.authorization,
    address: String(req.headers['x-real-ip'] ?? ''), // set by Vercel itself
    body,
  })
  res.status(out.status).json(out.body)
}
