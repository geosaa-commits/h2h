// Where the relay keeps its state: in memory (one computer) or in Redis (Vercel).
// A store offers change(fn), which runs fn(state) alone and saves the result, and stamp(), a cheap "has anything
// happened, and when is the next timer due" check.
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { emptyState, nextDue, Refused } from './relay.js'

export function memoryStore({ file = '', limits } = {}) {
  const state = emptyState()
  if (file) {
    try {
      state.people = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      // A missing file is a first start. A damaged one must not be overwritten.
      if (error.code !== 'ENOENT') throw error
    }
  }
  let saved = JSON.stringify(state.people)
  let version = 0
  return {
    everyMs: 100,
    stamp: async () => ({ version, due: nextDue(state, limits) }),
    async change(fn) {
      try {
        return fn(state)
      } finally {
        version++
        const people = JSON.stringify(state.people)
        if (file && people !== saved) {
          writeFileSync(file + '.tmp', people, { mode: 0o600 })
          renameSync(file + '.tmp', file)
        }
        saved = people
      }
    },
  }
}

const SAVE = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] ~= '' then redis.call('SET', KEYS[2], ARGV[2]) end
redis.call('SET', KEYS[3], ARGV[3], 'EX', 3600)
redis.call('SET', KEYS[4], ARGV[4], 'EX', 3600)
redis.call('DEL', KEYS[1])
return 1`
const UNLOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`
const [LOCK, PEOPLE, NOW, STAMP] = ['h2h:lock', 'h2h:people', 'h2h:now', 'h2h:stamp']

/** Redis over HTTP, as Upstash offers it on Vercel. One change at a time, guarded by a lock. */
export function redisStore({ url, token, limits, fetch: send = fetch }) {
  const redis = async (...command) => {
    const res = await send(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(command) })
    const data = await res.json()
    if (data.error) throw new Error(`Redis: ${data.error}`)
    return data.result
  }
  return {
    everyMs: 1000,
    async stamp() {
      const [version, due] = String((await redis('GET', STAMP)) ?? '').split(' ')
      return { version, due: Number(due) || Infinity }
    },
    async change(fn) {
      const mine = randomUUID()
      const giveUp = Date.now() + 8000
      while ((await redis('SET', LOCK, mine, 'NX', 'PX', 10_000)) !== 'OK') {
        if (Date.now() > giveUp) throw new Refused(503, 'h2h is very busy, try again in a moment')
        await new Promise((r) => setTimeout(r, 40 + Math.random() * 120))
      }
      let open = true
      try {
        const [people, now] = await redis('MGET', PEOPLE, NOW)
        const state = emptyState()
        if (people) state.people = JSON.parse(people)
        if (now) state.now = JSON.parse(now)
        const before = JSON.stringify(state.people)
        const result = fn(state)
        const after = JSON.stringify(state.people)
        const kept = await redis('EVAL', SAVE, 4, LOCK, PEOPLE, NOW, STAMP, mine, after === before ? '' : after, JSON.stringify(state.now), `${mine} ${nextDue(state, limits)}`)
        open = false
        if (!kept) throw new Refused(503, 'h2h is very busy, try again in a moment')
        return result
      } finally {
        if (open) await redis('EVAL', UNLOCK, 1, LOCK, mine).catch(() => {})
      }
    },
  }
}
