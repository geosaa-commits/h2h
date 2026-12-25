// A tiny stand-in for Upstash: just the commands store.js uses, with a delay so that requests really overlap.
import { writeFileSync } from 'node:fs'

export function fakeRedis(file) {
  const data = new Map()
  const run = (command) => {
    const [name, ...a] = command
    if (name === 'GET') return data.get(a[0]) ?? null
    if (name === 'MGET') return a.map((k) => data.get(k) ?? null)
    if (name === 'SET') return a.includes('NX') && data.has(a[0]) ? null : (data.set(a[0], a[1]), 'OK')
    if (name === 'EVAL') {
      const [script, n, ...rest] = a
      const [keys, args] = [rest.slice(0, n), rest.slice(n)]
      if (data.get(keys[0]) !== args[0]) return 0
      if (script.includes('SET')) {
        if (args[1]) {
          data.set(keys[1], args[1])
          if (file) writeFileSync(file, args[1])
        }
        data.set(keys[2], args[2])
        data.set(keys[3], args[3])
      }
      data.delete(keys[0])
      return 1
    }
    throw new Error('unexpected command ' + name)
  }
  return async (_, { body }) => {
    await new Promise((r) => setTimeout(r, 1 + Math.random() * 3))
    const result = run(JSON.parse(body))
    return { json: async () => ({ result }) }
  }
}
