// Runs the plugin's own code against the real relay, with a stand-in for Claude Code. Run: node --test tests/plugin.test.js
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { start } from '../server/server.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const open = []
after(() => open.forEach((close) => close()))

async function relay(limits) {
  const server = await start({ port: 0, holdMs: 250, limits: { goodbyeMs: 1500, perHour: 50, ...limits } })
  open.push(() => (server.closeAllConnections(), server.close()))
  return `http://127.0.0.1:${server.address().port}`
}

let copy = 0
/** One person with Claude Code open. */
async function person(server, { files = {}, saved = {}, offline = { tries: 0 } } = {}) {
  const { register } = await import(`../hooks/register.js?copy=${++copy}`)
  const hooks = []
  const store = new Map(Object.entries(saved))
  const panes = new Set()
  const toasts = []
  const timers = new Set()
  open.push(() => timers.forEach(clearInterval))
  const element = new Proxy({}, { get: (_, type) => (props) => ({ type, ...props, children: [props.children ?? []].flat() }) })
  const $ = {
    store: { get: async (k) => store.get(k), set: async (k, v) => void store.set(k, structuredClone(v)), delete: async (k) => void store.delete(k) },
    clock: {
      now: async () => Date.now(),
      sleep: (ms) => sleep(ms / 20),
      every: (ms, fn) => { const t = setInterval(fn, ms / 5); timers.add(t); return { cancel: () => clearInterval(t) } },
      after: (ms, fn) => { const t = setTimeout(fn, ms / 5); timers.add(t); return { cancel: () => clearTimeout(t) } },
    },
    command: { register: async () => {} },
    session: { surfaces: async () => ['terminal'] },
    fs: { exists: async (f) => f in files, read: async (f) => files[f] },
    http: { fetch: async (url, init) => { if (offline.tries > 0) { offline.tries--; throw new Error(`h2h: $.http.fetch(${url}) failed: ENOTFOUND: getaddrinfo ENOTFOUND`) } const r = await fetch(url, init); return { ok: r.ok, status: r.status, text: await r.text() } } },
    ui: {
      invalidate: () => {}, toast: (t) => toasts.push(t), resolve: () => element,
      panes: async () => [...panes].map((id) => ({ id })),
      open: async ({ id }) => (panes.add(id), { isPlaced: true }),
      close: async ({ id }) => { if (panes.delete(id)) await fire('ui.close', { id, origin: { kind: 'plugin' } }) },
    },
  }
  register((event, a, b) => hooks.push({ event, match: b ? a : {}, run: b ?? a }), { server, offer_after: 1 })
  const fire = async (event, e = {}) => {
    const chain = hooks.filter((h) => h.event === event && Object.entries(h.match).every(([k, v]) => e[k] === v))
    const go = (i) => async (ev) => (i < chain.length ? chain[i].run($, ev, go(i + 1)) : { core: true })
    return go(0)(e)
  }
  const draw = async (component) => {
    if (component === 'Pane' && !panes.has('h2h')) return null
    const tree = await fire('ui.render', { component, requestId: 'h2h', props: {} })
    return tree.core ? null : tree
  }
  const all = (node) => (node && typeof node === 'object' ? [node, ...node.children.flatMap(all)] : [])
  const words = (node) => (node === null ? '' : typeof node !== 'object' ? String(node) : [node.label ?? '', ...node.children.map(words)].join(' '))
  const both = async () => [await draw('AbovePrompt'), await draw('Pane')]
  const me = {
    fire, store, toasts, panes,
    seen: async () => (await both()).map(words).join('\n'),
    async sees(what, tries = 60) {
      for (; tries; tries--) {
        if (what instanceof RegExp ? what.test(await me.seen()) : (await me.seen()).includes(what)) return
        await sleep(50)
      }
      throw new Error(`never saw ${what} in:\n${await me.seen()}`)
    },
    find: async (key) => (await both()).flatMap(all).find((n) => n.key === key),
    async press(key) {
      const it = await me.find(key)
      assert.ok(it, `no "${key}" in:\n${await me.seen()}`)
      await it.onPress()
    },
    type: async (key, text) => (await me.find(key)).onSubmit(text),
    edit: async (key, text) => (await me.find(key)).onInput(text),
    ask: () => fire('turn.start', { turnId: String(Math.random()), text: 'TOP SECRET PROMPT' }),
    claudeDone: () => fire('turn.complete', { answer: 'TOP SECRET ANSWER' }),
    async hello(place = 'Brazil') {
      await me.ask()
      await me.sees('Say hello')
      await me.press('hello')
      if (!(await me.find('adult'))) return
      await me.edit('place', place)
      await me.press('adult')
      await me.press('save')
    },
  }
  await fire('session.start')
  return me
}

test('two people meet, talk, say goodbye, star each other and are offered a reunion', async () => {
  const server = await relay()
  const a = await person(server, { files: { 'package.json': '{"name":"acme-secret","dependencies":{"react":"1","@acme/internal":"1"}}', 'tsconfig.json': '' } })
  const b = await person(server, { files: { 'go.mod': 'module acme.internal/thing' } })
  await a.hello('Switzerland')
  await a.sees('Finding your human')
  await b.hello()
  await a.sees('Brazil')
  await b.sees('React, TypeScript, Node.js')
  assert.ok(!/acme|secret/i.test(await b.seen()))
  await a.type('msg', 'Hi there')
  await b.sees('Hi there')
  await b.type('msg', 'see github.com/acme/api')
  await b.sees('Not sent. That looks like a link')
  assert.match((await b.find('msg')).value, /^see github/)
  await b.type('msg', 'never mind')
  await a.sees('never mind')
  assert.equal((await b.find('msg')).value, '')
  await a.claudeDone()
  await a.sees('Claude is done. Say goodbye.')
  await b.sees('Their Claude is done. Say goodbye.')
  for (const p of [a, b]) {
    await p.sees('How was talking to')
    await p.press('Great')
    await p.press('star')
    await p.press('finish')
  }
  assert.ok(!a.panes.has('h2h'))
  await b.sees('Say hello') // b's Claude is still busy, so another human is offered
  await b.press('hello')
  await a.ask()
  await a.sees(/★ .+ is waiting too/)
  await a.press('hello')
  await a.sees('You know each other')
})

test('nobody there: tells the truth, keeps the thought local, asks before connecting', async () => {
  const server = await relay({ lonelyMs: 200 })
  const a = await person(server)
  await a.hello()
  await a.sees('No other human found.')
  await a.sees("We won't fake a human.")
  await a.type('thought', 'my password is: secret') // anything goes, it stays here
  await a.sees('my password is')
  const b = await person(server)
  await b.hello()
  await a.sees('Someone just turned up')
  await a.press('yes')
  await a.sees('Report and block')
  await b.sees('Report and block')
})

test('Claude finishing during reflection does not hurry anyone', async () => {
  const server = await relay({ lonelyMs: 150 })
  const a = await person(server)
  await a.hello()
  await a.sees('No other human found.')
  await a.claudeDone()
  await a.sees('there is no rush')
  await a.press('close')
  assert.ok(!a.panes.has('h2h'))
})

test('no offer for quick answers, while paused, or for helpers', async () => {
  const server = await relay()
  const a = await person(server)
  await a.ask()
  await a.claudeDone()
  await a.fire('turn.start', { turnId: 'x', agentId: 'helper' })
  await sleep(350)
  assert.equal((await a.seen()).trim(), '')
  await a.fire('command.run', { command: 'h2h', args: 'pause' })
  await a.ask()
  await sleep(350)
  assert.equal((await a.seen()).trim(), '')
  await a.fire('command.run', { command: 'h2h', args: 'resume' })
  await a.ask()
  await a.sees('Say hello')
  await a.claudeDone()
  await sleep(20)
  assert.equal((await a.seen()).trim(), '', 'the offer goes away when Claude is done')
})

test('under-18 box is required, unknown stacks are dropped', async () => {
  const a = await person(await relay())
  await a.fire('command.run', { command: 'h2h', args: '' })
  await a.edit('stack', 'Rust, Project Falcon')
  await a.sees('Rust · Somewhere on Earth')
  await a.press('save')
  await a.sees('Please confirm you are 18')
  assert.equal(a.store.has('profile'), false)
})

test('closing the pane leaves the chat, delete erases everything', async () => {
  const server = await relay()
  const [a, b] = [await person(server), await person(server)]
  await a.hello()
  await b.hello()
  await b.sees('Report and block')
  a.panes.delete('h2h')
  await a.fire('ui.close', { id: 'h2h', origin: { kind: 'person' } })
  await b.sees('left the chat')
  await a.fire('command.run', { command: 'h2h', args: 'delete' })
  assert.equal(a.store.size, 0)
  await b.press('star')
  await b.press('finish')
})

test('a failed address lookup is retried, then explained with a way to try again', async () => {
  const server = await relay()
  const once = await person(server, { offline: { tries: 1 } })
  await once.hello()
  await once.sees('Finding your human')
  await sleep(100)
  assert.ok(!(await once.seen()).includes('Cannot reach'))
  await once.fire('command.run', { command: 'h2h', args: 'delete' })
  const offline = { tries: 99 }
  const a = await person(server, { offline })
  await a.hello()
  await a.sees('Cannot reach the h2h server')
  assert.ok(!/ENOTFOUND|getaddrinfo/.test(await a.seen()))
  offline.tries = 0
  await a.press('retry')
  await a.sees('Finding your human')
})

test('a pane that vanished does not stop later offers', async () => {
  const a = await person(await relay())
  await a.fire('command.run', { command: 'h2h', args: '' })
  a.panes.clear() // gone without any close event
  await a.ask()
  await a.sees('Say hello')
})

test('says so when the server cannot be reached, and refuses an unsafe address', async () => {
  const a = await person('http://127.0.0.1:9')
  await a.hello()
  await a.sees('Cannot reach the h2h server')
  const b = await person('http://example.com')
  await b.hello()
  await b.sees('must start with https://')
})
