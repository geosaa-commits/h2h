// h2h while you wait: the Claude Code side.
// It never reads your prompts, Claude's answers or your code. Its only network calls go to the h2h server below.
import { cleanPlace, cleanStack, risky } from './filter.js'
import { nextQuestion } from './questions.js'
import { detectStack } from './stack.js'
import { band, pane } from './view.js'

const PANE = 'h2h'
const START = {
  stage: 'idle', // idle, offer, setup, find, alone, invite, chat, rate, error
  online: false, run: 0, after: 0, polling: false, fails: 0,
  peer: null, room: '', question: '', asked: [], msgs: [], thoughts: [], warn: '', draft: '',
  ending: false, endMine: false, endAt: 0, left: 10, why: '', rating: '', star: false,
  friend: '', again: false, answered: false, claudeDone: false,
}
const S = {
  ...START,
  server: '', delay: 15, token: '', nick: '', profile: { stack: [], place: '' }, ready: false, paused: false,
  working: false, needsYou: false, turn: '',
  form: { stack: [], place: '', adult: false }, seed: { stack: '', place: '' }, thenWait: false,
}
let offerTimer = null

export function register(on, options) {
  S.server = String(options.server ?? '').trim().replace(/\/+$/, '')
  S.delay = Number(options.offer_after) || 15

  on('session.start', async ($, e, next) => {
    S.token = (await $.store.get('token')) ?? ''
    S.nick = (await $.store.get('nick')) ?? ''
    S.paused = (await $.store.get('paused')) === true
    const saved = await $.store.get('profile')
    if (saved) {
      S.profile = { stack: cleanStack(saved.stack), place: cleanPlace(saved.place) }
      S.ready = true
    }
    $.clock.every(1000, () => tick($))
    // After a plugin update, a pane from before has nothing behind it
    if ((await $.ui.panes()).some((p) => p.id === PANE)) await $.ui.close({ id: PANE })
    if (!S.ready && !(await $.store.get('greeted'))) {
      await $.store.set('greeted', true)
      $.ui.toast(`h2h is ready. It offers a chat when Claude has been busy for ${S.delay} seconds. Type /h2h to set it up.`)
    }
    await $.command.register({ name: 'h2h', description: 'Talk to another human while Claude works', argumentHint: '[hello|pause|resume|delete]', immediate: true })
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      S.working = true
      S.turn = e.turnId
      offerTimer?.cancel()
      if (!S.paused) offerTimer = $.clock.after(S.delay * 1000, () => offer($, e.turnId))
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      S.working = false
      S.needsYou = false
      offerTimer?.cancel()
      // Not awaited: h2h must never hold Claude Code up
      claudeDone($).catch(() => {})
    }
    return result
  })

  on('session.state', async ($, e, next) => {
    const waiting = e.status === 'waiting'
    if (waiting !== S.needsYou) {
      S.needsYou = waiting
      if (S.stage !== 'idle') redraw($)
    }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (S.online) await call($, 'leave').catch(() => {})
    Object.assign(S, START, { run: S.run + 1 })
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    // The person closed the pane themselves: that means leaving
    if (e.id === PANE && e.origin?.kind === 'person') await reset($)
    return result
  })

  on('command.run', { command: 'h2h' }, async ($, e) => {
    const word = String(e.args ?? '').trim().toLowerCase()
    if (word === 'pause' || word === 'resume') {
      S.paused = word === 'pause'
      await $.store.set('paused', S.paused)
      if (S.stage === 'offer') await reset($)
      $.ui.toast(S.paused ? 'h2h is paused. Type /h2h resume to bring it back.' : 'h2h is back on.')
    } else if (word === 'delete') await erase($)
    else if (word === 'hello') {
      if (['idle', 'offer'].includes(S.stage)) await hello($)
      else await show($)
    } else if (['idle', 'offer'].includes(S.stage)) await setup($, false)
    else await show($)
    return {}
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (S.stage !== 'offer' || e.props.hasSurvey) return next(e)
    return band($.ui.resolve(e), S, { hello: () => hello($), skip: () => reset($) })
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const set = (change) => {
      Object.assign(S, change)
      redraw($)
    }
    return pane($.ui.resolve(e), S, {
      formStack: (value) => set({ form: { ...S.form, stack: cleanStack(value) } }),
      formPlace: (value) => set({ form: { ...S.form, place: cleanPlace(value) } }),
      adult: () => set({ form: { ...S.form, adult: !S.form.adult }, warn: '' }),
      save: () => saveProfile($),
      close: () => finish($),
      thought: (value) => value.trim() && set({ thoughts: [...S.thoughts, value.trim()].slice(-5) }),
      another: () => set(ask()),
      accept: () => reply($, true),
      decline: () => reply($, false),
      say: (value) => say($, value),
      question: () => attempt($, 'question'),
      leave: () => attempt($, 'leave'),
      report: () => report($),
      rating: (rating) => set({ rating }),
      star: () => set({ star: !S.star }),
      finish: () => rate($),
      retry: () => look($),
    })
  })
}

/** A new random question for someone reflecting alone, without repeats. */
const ask = () => {
  const question = nextQuestion(S.asked)
  return { question, asked: [...S.asked, question].slice(-60) }
}

function redraw($) {
  $.ui.invalidate('ui.render')
}

async function show($) {
  await $.ui.open({ id: PANE, title: 'h2h', focus: true, columns: 56, rows: 26 })
  redraw($)
}

/** Forgets the current visit. Saved settings stay. */
async function reset($) {
  const wasOnline = S.online
  Object.assign(S, START, { run: S.run + 1 })
  redraw($)
  if (wasOnline) await call($, 'leave').catch(() => {})
}

/** Closes the pane and, when Claude is still busy after a chat, offers another human. */
async function finish($, offerAgain = false) {
  await $.ui.close({ id: PANE })
  await reset($)
  if (offerAgain && S.working && !S.paused) await offer($, S.turn)
}

// ---- the h2h server
async function call($, action, body = {}) {
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(S.server)) throw Object.assign(new Error('The h2h server address must start with https://'), { known: true })
  const send = () =>
    $.http.fetch(`${S.server}/v1/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${S.token}` },
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    })
  let res
  try {
    res = await send()
  } catch (error) {
    // The address could not be looked up or reached, so nothing was sent: safe to try once more
    if (!/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/.test(String(error?.message ?? error))) throw error
    await $.clock.sleep(1500)
    res = await send()
  }
  let data = {}
  try {
    data = JSON.parse(res.text)
  } catch {
    // Not JSON: judged by its status below
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `The h2h server answered ${res.status}`), { status: res.status })
  return data
}

async function join($) {
  const { token, nick } = await call($, 'register')
  S.token = token
  S.nick = nick
  await $.store.set('token', token)
  await $.store.set('nick', nick)
}

// ---- the visit
async function offer($, turnId) {
  // A visit whose pane is gone, however it was closed, must not keep new offers away
  if (!['idle', 'offer', 'chat'].includes(S.stage) && !(await $.ui.panes()).some((p) => p.id === PANE)) await reset($)
  if (!S.working || S.paused || S.stage !== 'idle' || S.turn !== turnId) return
  if (!(await $.session.surfaces()).length) return // nobody is looking
  let friend = ''
  if (S.ready && S.token) friend = (await call($, 'friend').catch(() => ({}))).friend ?? ''
  if (!S.working || S.paused || S.stage !== 'idle' || S.turn !== turnId) return
  Object.assign(S, { stage: 'offer', friend })
  redraw($)
}

async function hello($) {
  if (!S.ready) return setup($, true)
  await look($)
}

async function setup($, thenWait) {
  const profile = S.ready ? S.profile : { stack: await detectStack($), place: '' }
  Object.assign(S, START, {
    run: S.run + 1, stage: 'setup', thenWait,
    form: { ...profile, adult: S.ready }, seed: { stack: profile.stack.join(', '), place: profile.place },
  })
  await show($)
}

async function saveProfile($) {
  if (!S.form.adult) {
    S.warn = 'h2h is for adults. Please confirm you are 18 or older.'
    return redraw($)
  }
  S.profile = { stack: S.form.stack, place: S.form.place }
  S.ready = true
  await $.store.set('profile', S.profile)
  if (S.thenWait) return look($)
  await finish($)
  $.ui.toast('Saved. h2h will ask next time Claude is busy.')
}

/** Joins the queue. */
async function look($) {
  const run = S.run + 1
  Object.assign(S, START, { run, stage: 'find' })
  await show($)
  try {
    if (!S.token) await join($)
    try {
      S.nick = (await call($, 'wait', S.profile)).nick
    } catch (error) {
      if (error.status !== 401) throw error
      await join($) // the server no longer knows us
      S.nick = (await call($, 'wait', S.profile)).nick
    }
  } catch (error) {
    if (S.run === run) fail($, error)
    return
  }
  if (S.run !== run) return void call($, 'leave').catch(() => {})
  S.online = true
  redraw($)
}

function fail($, error) {
  const known = error.status || error.known ? error.message : `Cannot reach the h2h server (${S.server.replace(/^https?:\/\//, '')}). Check your internet connection, or a VPN or firewall, then try again.`
  Object.assign(S, { stage: 'error', online: false, warn: known })
  redraw($)
}

/** Once a second: the countdown, and one open request for news. */
function tick($) {
  if (S.stage === 'chat' && S.ending) countdown($).catch(() => {})
  if (S.online && !S.polling) news($).catch(() => {})
}

async function countdown($) {
  const left = Math.max(0, Math.min(10, Math.ceil((S.endAt - (await $.clock.now())) / 1000)))
  if (left !== S.left) {
    S.left = left
    redraw($)
  }
}

async function news($) {
  const run = S.run
  S.polling = true
  try {
    const { events = [] } = await call($, 'poll', { after: S.after })
    if (S.run !== run) return
    S.fails = 0
    for (const event of events) {
      if (S.run !== run) return
      S.after = Math.max(S.after, event.seq)
      await heard($, event)
    }
    if (events.length) redraw($)
  } catch (error) {
    if (S.run === run && ++S.fails >= 5) {
      if (S.stage === 'chat') over($, 'gone')
      else fail($, error)
    }
  } finally {
    if (S.run === run) S.polling = false
  }
}

async function heard($, event) {
  if (event.type === 'matched') {
    Object.assign(S, { stage: 'chat', peer: event.peer, room: event.room, question: event.question, again: event.again, msgs: [], warn: '', draft: '' })
  } else if (event.type === 'said') S.msgs = [...S.msgs, { mine: event.mine, text: event.text }].slice(-50)
  else if (event.type === 'question') S.question = event.text
  else if (event.type === 'alone') Object.assign(S, { stage: 'alone', ...ask() })
  else if (event.type === 'invite') Object.assign(S, { stage: 'invite', friend: event.friend, answered: false })
  else if (event.type === 'uninvite') Object.assign(S, { stage: 'alone', friend: '' })
  else if (event.type === 'ending') {
    Object.assign(S, { ending: true, endMine: event.mine, endAt: (await $.clock.now()) + event.ms, left: Math.min(10, Math.ceil(event.ms / 1000)) })
    if (!event.mine) $.ui.toast('Their Claude is done. 10 seconds to say goodbye.')
  } else if (event.type === 'ended') over($, event.reason)
  else if (event.type === 'away') {
    // The server restarted or lost sight of us
    if (S.stage === 'chat') over($, 'gone')
    else await look($)
  }
}

function over($, why) {
  Object.assign(S, { stage: 'rate', online: false, ending: false, why })
  redraw($)
}

/** Claude has its answer: stop looking, or start the goodbye. */
async function claudeDone($) {
  if (S.stage === 'offer') await reset($)
  else if (S.stage === 'chat') {
    if (S.ending) return
    $.ui.toast('Claude is done. 10 seconds to say goodbye.')
    await call($, 'done').catch(() => {})
  } else if (S.stage === 'find') {
    await finish($)
    $.ui.toast('Claude is done. No other human turned up this time.')
  } else if (S.stage === 'alone' || S.stage === 'invite') {
    Object.assign(S, { stage: 'alone', online: false, claudeDone: true, run: S.run + 1, polling: false })
    redraw($)
    await call($, 'leave').catch(() => {})
  }
}

// ---- what people press
async function say($, value) {
  const text = value.trim()
  if (!text || S.stage !== 'chat') return
  const give = (warn) => {
    // Hand the text back, so nothing typed is lost. The space makes the field take it even if it did before.
    Object.assign(S, { warn, draft: S.draft === text ? text + ' ' : text })
    redraw($)
  }
  const why = risky(text)
  if (why) return give(`Not sent. That looks like ${why}. Keep it human.`)
  if (text.length > 500) return give('Not sent. That is too long, 500 characters at most.')
  try {
    await call($, 'say', { text })
    Object.assign(S, { warn: '', draft: '' })
    redraw($)
  } catch (error) {
    give(error.status === 422 ? `Not sent. That looks like ${error.message}. Keep it human.` : `Not sent: ${error.message}`)
  }
}

async function reply($, yes) {
  if (S.stage !== 'invite') return
  Object.assign(S, yes ? { answered: true } : { stage: 'alone' })
  redraw($)
  await call($, 'answer', { yes }).catch(() => {
    if (S.stage === 'invite') S.stage = 'alone'
    redraw($)
  })
}

async function attempt($, action) {
  try {
    await call($, action)
  } catch (error) {
    if (action === 'leave') return over($, 'you')
    S.warn = error.message
    redraw($)
  }
}

async function rate($) {
  const { room, rating, star } = S
  if (rating || star) await call($, 'rate', { room, rating, star }).catch(() => $.ui.toast('Your rating could not be saved.'))
  await finish($, true)
}

async function report($) {
  const { room, peer } = S
  let text = `${peer.nick} is reported and blocked. You will not be paired again.`
  await call($, 'report', { room }).catch(() => (text = 'The report could not be sent. You have left the chat.'))
  await finish($)
  $.ui.toast(text)
}

async function erase($) {
  try {
    if (S.token) await call($, 'erase')
  } catch (error) {
    if (error.status !== 401) return void $.ui.toast('Nothing was deleted: the h2h server cannot be reached. Try again later.')
  }
  for (const key of ['token', 'nick', 'profile', 'paused', 'greeted']) await $.store.delete(key)
  await $.ui.close({ id: PANE })
  Object.assign(S, START, { run: S.run + 1, token: '', nick: '', ready: false, paused: false, profile: { stack: [], place: '' } })
  redraw($)
  $.ui.toast('Your nickname, stars and ratings are deleted.')
}
