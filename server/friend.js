#!/usr/bin/env node
// Join the chat from a plain terminal, as the second real person. Handy for trying h2h with two windows.
// Run: node server/friend.js [server address]
import { createInterface } from 'node:readline'

const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '')
let token = ''
const call = async (action, body = {}) => {
  const res = await fetch(`${base}/v1/${action}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data
}
const me = await call('register')
token = me.token
await call('wait', { stack: ['Go', 'Postgres'], place: 'Brazil' })
console.log(`You are ${me.nick}. Waiting for someone… Type to talk. /star stars them after the chat, /quit leaves.`)

let room = ''
const lines = createInterface({ input: process.stdin })
lines.on('line', async (line) => {
  try {
    if (line === '/quit') return await quit()
    if (line === '/yes') await call('answer', { yes: true })
    else if (line === '/star') await call('rate', { room, rating: 'Great', star: true }).then(() => console.log('Starred.'))
    else if (line.trim()) await call('say', { text: line })
  } catch (error) {
    console.log(`(not sent: ${error.message})`)
  }
})
async function quit() {
  await call('leave').catch(() => {})
  process.exit(0)
}
process.on('SIGINT', quit)

for (let after = 0; ; ) {
  const { events } = await call('poll', { after })
  for (const e of events) {
    after = Math.max(after, e.seq)
    if (e.type === 'matched') {
      room = e.room
      console.log(`\nConnected to ${e.peer.nick} (${e.peer.stack.join(', ') || 'stack hidden'}, ${e.peer.place || 'somewhere on Earth'})\n  ${e.question}\n`)
    } else if (e.type === 'said' && !e.mine) console.log(`Them: ${e.text}`)
    else if (e.type === 'question') console.log(`\n  ${e.text}\n`)
    else if (e.type === 'alone') console.log('No other human found yet. Still looking…')
    else if (e.type === 'invite') console.log('Someone turned up. Type /yes to talk to them.')
    else if (e.type === 'ending') console.log('Their Claude is done. 10 seconds to say goodbye.')
    else if (e.type === 'ended') {
      console.log('The chat is over. /star to star them, or wait for the next person.')
      setTimeout(async () => {
        after = 0
        await call('wait', { stack: ['Go', 'Postgres'], place: 'Brazil' }).catch(() => {})
      }, 15_000)
    }
  }
  if (events[0]?.type === 'away') await new Promise((r) => setTimeout(r, 1000))
}
