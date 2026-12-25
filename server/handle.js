// Turns an HTTP request into a relay action. Used by server.js and by the Vercel function.
import { act, Refused } from './relay.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function createHandler({ store, limits, holdMs = 20_000 }) {
  const run = (action, asked) => {
    let refused
    return store
      .change((state) => {
        try {
          return act(state, Date.now(), action, asked, limits)
        } catch (error) {
          if (!(error instanceof Refused)) throw error
          refused = error // timers that were settled on the way are still saved
        }
      })
      .then((result) => {
        if (refused) throw refused
        return result
      })
  }
  /** Answers as soon as there is news, or after holdMs. */
  async function poll(asked) {
    const until = Date.now() + holdMs
    let { version } = await store.stamp()
    for (;;) {
      const news = await run('poll', asked)
      if (news.events.length || Date.now() >= until) return news
      version = (await store.stamp()).version
      for (;;) {
        await sleep(store.everyMs)
        const now = await store.stamp()
        if (now.version !== version || Date.now() >= now.due || Date.now() >= until) break
      }
    }
  }
  return async function handle({ method, action, authorization = '', address = '', body }) {
    try {
      if (method !== 'POST') throw new Refused(405, 'POST only')
      const asked = { token: authorization.replace(/^Bearer /, ''), address, body: body && typeof body === 'object' ? body : {} }
      if (action === 'tick') throw new Refused(404, 'not found')
      return { status: 200, body: await (action === 'poll' ? poll(asked) : run(action, asked)) }
    } catch (error) {
      if (error instanceof Refused) return { status: error.status, body: { error: error.message } }
      console.error(error)
      return { status: 500, body: { error: 'something went wrong' } }
    }
  }
}

/** Reads a small JSON body. */
export async function readBody(req) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 4096) return { error: [413, 'too large'] }
  }
  try {
    return { body: text ? JSON.parse(text) : {} }
  } catch {
    return { error: [400, 'not JSON'] }
  }
}
