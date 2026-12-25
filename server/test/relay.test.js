import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test as run } from 'node:test'
import { start } from '../server.js'
import { memoryStore, overHttp, overTcp, redisStore } from '../store.js'
import { fakeRedis } from './fake-redis.js'
import { QUESTIONS } from '../../hooks/questions.js'
import { cleanPlace, cleanStack, risky } from '../../hooks/filter.js'

const servers = []
after(() => servers.forEach((s) => (s.closeAllConnections(), s.close())))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Set TEST_REDIS=redis://127.0.0.1:6379 to use a real, empty Redis as well. It is wiped between tests.
const REAL = process.env.TEST_REDIS
for (const kind of ['memory', 'redis', ...(REAL ? ['real redis'] : [])]) suite(kind)

function suite(kind) {
const test = (name, fn) => run(`${name} (${kind})`, fn)
async function world(given = {}, { file = '' } = {}) {
  const limits = { goodbyeMs: 150, lonelyMs: 5000, perHour: 50, ...given }
  let store = memoryStore({ file, limits })
  if (kind === 'redis') {
    store = { ...redisStore({ send: overHttp({ url: 'http://redis', token: 'x', fetch: fakeRedis(file) }), limits }), everyMs: 60 }
  } else if (kind === 'real redis') {
    const send = overTcp({ url: REAL })
    await send(['FLUSHDB'])
    after(() => send.close())
    const keep = async (command) => {
      const result = await send(command)
      if (file && command[0] === 'EVAL' && command[8]) writeFileSync(file, command[8])
      return result
    }
    store = { ...redisStore({ send: keep, limits }), everyMs: 60 }
  }
  const server = await start({ port: 0, limits, holdMs: 400, store })
  servers.push(server)
  const base = `http://127.0.0.1:${server.address().port}`
  const raw = (action, body, token) =>
    fetch(`${base}/v1/${action}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body ?? {}) })
  return async function person(token) {
    if (!token) token = (await (await raw('register')).json()).token
    let seen = 0
    const me = {
      token,
      raw: (a, b) => raw(a, b, token),
      async do(a, b) {
        const res = await raw(a, b, token)
        const data = await res.json()
        if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status })
        return data
      },
      async wait(b) {
        seen = 0
        return me.do('wait', { stack: ['Go'], place: 'Brazil', ...b })
      },
      async until(type, tries = 12) {
        while (tries--) {
          const { events } = await me.do('poll', { after: seen })
          for (const e of events) {
            seen = Math.max(seen, e.seq)
            if (e.type === type) return e
          }
        }
        throw new Error('never saw ' + type)
      },
    }
    return me
  }
}
async function meet(a, b) {
  await a.wait()
  await b.wait()
  return Promise.all([a.until('matched'), b.until('matched')])
}

test('a whole visit: match, talk, countdown, stars, reunion', async () => {
  const person = await world()
  const [a, b, c] = [await person(), await person(), await person()]
  await a.wait({ stack: ['TypeScript', 'SecretProject'], place: 'Switzerland' })
  await b.wait()
  const [ma, mb] = await Promise.all([a.until('matched'), b.until('matched')])
  assert.equal(ma.question, mb.question)
  assert.deepEqual(mb.peer.stack, ['TypeScript'], 'names off the public list never reach the other person')
  assert.deepEqual(Object.keys(mb.peer).sort(), ['nick', 'place', 'stack'])
  await a.do('say', { text: 'Hello there' })
  assert.equal((await b.until('said')).text, 'Hello there')
  await b.do('question')
  assert.notEqual((await a.until('question')).text, ma.question)
  await a.do('done')
  assert.equal((await a.until('ending')).mine, true)
  assert.equal((await b.until('ending')).mine, false)
  await b.do('say', { text: 'Bye!' })
  assert.equal((await b.until('ended')).reason, 'time')
  await assert.rejects(a.do('say', { text: 'late' }), { status: 409 })
  await a.do('rate', { room: ma.room, rating: 'Great', star: true })
  await b.wait()
  assert.equal((await a.do('friend')).friend, '', 'one star alone is never revealed')
  await b.do('rate', { room: ma.room, rating: 'Good', star: true })
  assert.notEqual((await a.do('friend')).friend, '')
  await b.do('leave')
  await b.wait()
  await b.do('leave')
  // c has waited longer, but the mutual star wins
  await c.wait()
  await c.do('leave')
  const [, again] = await meet(a, b)
  assert.equal(again.again, true)
})

test('a mutual star is chosen over someone who waited longer', async () => {
  const person = await world()
  const [a, b, c, d] = [await person(), await person(), await person(), await person()]
  const [m] = await meet(a, b)
  await a.do('leave')
  for (const p of [a, b]) await p.do('rate', { room: m.room, rating: 'Great', star: true })
  // c is told to wait alone and b arrives while c is blocked by nothing: keep c and b apart by pairing order
  const [mc] = await meet(c, b)
  await c.do('report', { room: mc.room })
  await c.wait()
  await b.wait()
  await a.wait()
  assert.equal((await a.until('matched')).again, true)
  await d.wait()
  assert.equal((await d.until('matched')).again, false)
})

test('nobody there: says so, then asks before connecting', async () => {
  const person = await world({ lonelyMs: 100 })
  const [a, b] = [await person(), await person()]
  await a.wait()
  await a.until('alone')
  await b.wait()
  await a.until('invite')
  await a.do('answer', { yes: true })
  await Promise.all([a.until('matched'), b.until('matched')])
})

test('saying no keeps both people waiting, apart', async () => {
  const person = await world({ lonelyMs: 100 })
  const [a, b, c] = [await person(), await person(), await person()]
  await a.wait()
  await a.until('alone')
  await b.wait()
  await a.until('invite')
  await a.do('answer', { yes: false })
  await b.until('alone')
  await c.wait()
  await a.until('invite')
})

test('two people who both ignore an invitation go back to waiting', async () => {
  const person = await world({ lonelyMs: 60, inviteMs: 120 })
  const [a, b, c] = [await person(), await person(), await person()]
  const [m] = await meet(a, b)
  await a.do('report', { room: m.room })
  await a.wait()
  await a.until('alone')
  await b.wait()
  await b.until('alone')
  await c.wait() // invites a; a ignores it, so c is offered to b, who ignores it too
  await a.until('invite')
  await a.until('uninvite')
  await b.until('invite')
  await b.until('uninvite')
  await c.until('alone')
})

test('Claude finishing while someone waits takes them out of the queue', async () => {
  const person = await world()
  const [a, b] = [await person(), await person()]
  await a.wait()
  await a.do('done')
  await b.wait()
  const { events } = await b.do('poll', { after: 0 })
  assert.deepEqual(events, [])
})

test('report ends the chat, blocks both ways and keeps the last messages', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'h2h-')), 'data.json')
  const person = await world({}, { file })
  const [a, b] = [await person(), await person()]
  const [m] = await meet(a, b)
  await b.do('say', { text: 'something rude' })
  assert.ok(!readFileSync(file, 'utf8').includes('something rude'), 'messages are not stored before a report')
  await a.do('report', { room: m.room })
  await b.until('ended')
  assert.ok(readFileSync(file, 'utf8').includes('something rude'))
  await a.wait()
  await b.wait()
  assert.deepEqual((await a.do('poll', { after: 0 })).events, [])
})

test('questions are random and do not repeat within a chat', async () => {
  const person = await world()
  const [a, b] = [await person(), await person()]
  const seen = [(await meet(a, b))[0].question]
  for (let i = 0; i < 30; i++) {
    await b.do('question')
    seen.push((await a.until('question')).text)
  }
  assert.equal(new Set(seen).size, 31)
  const places = seen.map((q) => QUESTIONS.indexOf(q))
  assert.notDeepEqual(places, [...places].sort((x, y) => x - y), 'not in list order')
})

test('strangers and wrong tokens get nothing', async () => {
  const person = await world()
  const [a, b, c] = [await person(), await person(), await person()]
  const [m] = await meet(a, b)
  await assert.rejects(c.do('rate', { room: m.room, star: true }), { status: 404 })
  await assert.rejects(c.do('report', { room: m.room }), { status: 404 })
  for (const bad of ['', 'x.y', '__proto__.x', a.token.split('.')[0] + '.wrong']) {
    assert.equal((await (await person(bad || 'none')).raw('friend')).status, 401)
  }
  assert.equal((await a.raw('constructor')).status, 404)
  assert.equal((await a.raw('say', { text: 'x'.repeat(5000) })).status, 413)
})

test('someone who vanishes does not leave the other hanging', async () => {
  const person = await world({ goneMs: 700 })
  const [a, b] = [await person(), await person()]
  await meet(a, b)
  assert.equal((await a.until('ended')).reason, 'gone')
})

test('erasing removes the person and every star given to them', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'h2h-')), 'data.json')
  const person = await world({}, { file })
  const [a, b] = [await person(), await person()]
  const [m] = await meet(a, b)
  await a.do('leave')
  await b.do('rate', { room: m.room, star: true })
  await a.do('erase')
  assert.ok(!readFileSync(file, 'utf8').includes(a.token.split('.')[0]))
  await assert.rejects(a.do('friend'), { status: 401 })
})

test('private details are stopped, ordinary talk is not', async () => {
  const person = await world()
  const [a, b] = [await person(), await person()]
  await meet(a, b)
  await assert.rejects(a.do('say', { text: 'look at github.com/acme/api' }), { status: 422 })
  for (const bad of ['me@acme.ch', 'password: hunter2', 'sk-abcdefgh12345678', 'open /srv/app/config.yml', 'ip 10.0.0.12', 'call +41 79 123 45 67', 'const x = foo();'])
    assert.ok(risky(bad), bad)
  for (const fine of ['Hi! Also stuck waiting?', 'I was born in 1984; you?', 'My password habits are terrible', 'and/or both, who knows...', 'I moved here in 2019. Loved it.', 'That is unbelievably, extraordinarily kind', 'Go is fun'])
    assert.equal(risky(fine), '', fine)
  assert.deepEqual(cleanStack('react, Acme Internal, typescript'), ['React', 'TypeScript'])
  assert.equal(cleanPlace('Zürich, Switzerland'), 'Zürich, Switzerland')
  assert.equal(cleanPlace('Bahnhofstrasse 12'), '')
  await sleep(1)
})
}
