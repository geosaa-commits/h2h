// The h2h relay: pairs two people who are waiting and passes short messages between them.
//
// It is one plain object (`state`) and one function per action. Nothing here waits, reads the clock by itself or
// touches the network, so the same rules run on your computer (memory) and on Vercel (Redis). See store.js.
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { cleanPlace, cleanStack, risky } from '../hooks/filter.js'
import { nextQuestion } from '../hooks/questions.js'

const ANIMALS = ('Otter Heron Fox Badger Lynx Owl Hare Wren Seal Moose Crane Beaver Raven Ibex Gecko Panda Koala Puffin Marmot ' +
  'Falcon Bison Dolphin Hedgehog Magpie Tapir Walrus Kestrel Newt Robin Stork').split(' ')
const MOODS = ('Quiet Brave Curious Gentle Merry Patient Sunny Wild Calm Bright Clever Sleepy Lucky Bold Kind Swift ' +
  'Dreamy Humble Jolly Witty').split(' ')

export const LIMITS = {
  lonelyMs: 20_000, // no match for this long: tell the person the truth
  goodbyeMs: 10_000, // the countdown
  inviteMs: 20_000, // time to answer "someone turned up"
  goneMs: 45_000, // silent for this long: treated as disconnected
  rateMs: 15 * 60_000, // how long after a chat it can be rated or reported; its messages are then deleted
  perHour: 20, // new accounts from one address
  textMax: 500,
}

export class Refused extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** `people` is kept. `now` is what is happening at this moment and may be lost without harm. */
export const emptyState = () => ({ people: { users: {}, reports: [] }, now: { live: {}, rooms: {}, invites: {}, joined: {} } })

const sha = (text) => createHash('sha256').update(text).digest('hex')
const newId = () => randomBytes(9).toString('base64url')
const pick = (list) => list[randomInt(list.length)]

/** Runs one action at time `t`. Overdue timers are settled first. */
export function act(state, t, action, { token, address, body = {} } = {}, limits = {}) {
  const L = { ...LIMITS, ...limits }
  const { users, reports } = state.people
  const { live, rooms, invites, joined } = state.now

  const tell = (id, event) => {
    const p = live[id]
    if (!p) return
    p.events.push({ ...event, seq: ++p.seq })
    if (p.events.length > 200) p.events.shift()
  }
  const mutual = (a, b) => Boolean(users[a]?.stars.includes(b) && users[b]?.stars.includes(a))
  const blocked = (a, b) => Boolean(users[a]?.blocks.includes(b) || users[b]?.blocks.includes(a))
  const looking = (p) => p.state === 'open' || p.state === 'lonely'
  const roomOf = (id) => rooms[live[id]?.room]
  const otherIn = (pair, id) => pair.find((u) => u !== id)

  // ---- pairing
  function match(id) {
    const me = live[id]
    if (!me || !looking(me)) return
    const others = Object.keys(live).filter((o) => o !== id && looking(live[o]) && t - live[o].seen < L.goneMs && !blocked(id, o) && !me.refused.includes(o))
    // A mutual star first, then someone actively looking, then whoever waited longest.
    others.sort((a, b) => mutual(id, b) - mutual(id, a) || (live[b].state === 'open') - (live[a].state === 'open') || live[a].since - live[b].since)
    const other = others[0]
    if (!other) return
    const pair = [id, other]
    const need = pair.filter((u) => live[u].state === 'lonely')
    if (!need.length) return open(pair)
    // Someone who was told they are alone is asked before being connected.
    const key = newId()
    invites[key] = { pair, need, until: t + L.inviteMs }
    for (const u of pair) {
      Object.assign(live[u], { was: live[u].state, state: 'held', invite: key })
      if (need.includes(u)) tell(u, { type: 'invite', friend: mutual(id, other) ? users[otherIn(pair, u)].nick : '' })
    }
  }
  function open(pair) {
    const room = newId()
    const question = nextQuestion()
    rooms[room] = { pair, asked: [question], log: [], over: false, rated: [], ends: 0, until: 0 }
    for (const u of pair) Object.assign(live[u], { state: 'chat', room, invite: '' })
    for (const u of pair) {
      const o = otherIn(pair, u)
      tell(u, { type: 'matched', room, question, again: mutual(u, o), peer: { nick: users[o].nick, stack: live[o].stack, place: live[o].place } })
    }
  }
  /** Ends an invitation without a chat. `apart` keeps the two from being paired again during this wait. */
  function release(key, apart) {
    const invite = invites[key]
    if (!invite) return
    delete invites[key]
    for (const u of invite.pair) {
      const p = live[u]
      if (p?.invite !== key) continue
      if (apart) p.refused.push(otherIn(invite.pair, u))
      Object.assign(p, { invite: '', state: p.was })
      if (p.state === 'lonely') tell(u, { type: 'uninvite' })
      else if (t - p.since >= L.lonelyMs) lonely(u)
    }
    invite.pair.forEach(match)
  }
  function lonely(id) {
    live[id].state = 'lonely'
    tell(id, { type: 'alone' })
  }
  function close(key, reason, by) {
    const room = rooms[key]
    if (!room || room.over) return
    Object.assign(room, { over: true, until: t + L.rateMs })
    for (const u of room.pair) {
      if (live[u]?.room !== key) continue
      Object.assign(live[u], { room: '', state: 'after' })
      tell(u, { type: 'ended', reason: reason === 'left' && u === by ? 'you' : reason })
    }
  }
  function leave(id) {
    const p = live[id]
    if (!p) return
    if (p.room) return close(p.room, 'left', id)
    const { invite } = p
    delete live[id]
    if (invite) release(invite, false)
  }

  // ---- overdue timers
  for (const [key, room] of Object.entries(rooms)) {
    if (!room.over && room.ends && t >= room.ends) close(key, 'time')
    if (room.over && t >= room.until) delete rooms[key]
  }
  for (const [id, p] of Object.entries(live)) {
    if (!live[id] || t - p.seen <= L.goneMs) continue
    if (p.room) close(p.room, 'gone')
    leave(id)
  }
  for (const [key, invite] of Object.entries(invites)) if (t >= invite.until) release(key, true)
  for (const [id, p] of Object.entries(live)) if (p.state === 'open' && t - p.since >= L.lonelyMs) lonely(id)
  for (const [from, times] of Object.entries(joined)) {
    joined[from] = times.filter((x) => t - x < 3600_000)
    if (!joined[from].length) delete joined[from]
  }

  // ---- who is asking
  if (action === 'tick') return {}
  if (action === 'register') {
    // Only a short fingerprint of the address is kept, for an hour, to slow down mass sign-ups.
    const from = sha('h2h ' + address).slice(0, 16)
    const recent = Object.hasOwn(joined, from) ? joined[from] : []
    if (recent.length >= L.perHour) throw new Refused(429, 'too many new accounts, try later')
    joined[from] = [...recent, t]
    const id = newId()
    const secret = randomBytes(24).toString('base64url')
    const nick = `${pick(MOODS)} ${pick(ANIMALS)}`
    users[id] = { hash: sha(secret), nick, stars: [], blocks: [], ratings: {}, reported: 0 }
    return { token: `${id}.${secret}`, nick }
  }
  const [id, secret] = String(token ?? '').split('.')
  if (!secret || !Object.hasOwn(users, id) || users[id].hash !== sha(secret)) throw new Refused(401, 'unknown user')
  const me = users[id]
  const chat = () => {
    const room = roomOf(id)
    if (!room || room.over) throw new Refused(409, 'no chat is open')
    return room
  }
  const past = () => {
    const room = Object.hasOwn(rooms, String(body.room)) ? rooms[body.room] : null
    if (!room?.pair.includes(id)) throw new Refused(404, 'that chat is no longer available')
    return [room, otherIn(room.pair, id)]
  }

  const actions = {
    poll() {
      const p = live[id]
      if (!p) return { events: [{ type: 'away', seq: 0 }] }
      p.seen = t
      return { events: p.events.filter((e) => e.seq > (Number(body.after) || 0)) }
    },
    wait() {
      if (live[id]?.room) throw new Refused(409, 'you are already in a chat in another window')
      if (me.reported >= 3) throw new Refused(403, 'this account is paused after several reports')
      leave(id)
      live[id] = { state: 'open', stack: cleanStack(body.stack), place: cleanPlace(body.place), events: [], seq: 0, seen: t, since: t, refused: [], room: '', invite: '', sent: [] }
      match(id)
      return { nick: me.nick }
    },
    answer() {
      const key = live[id]?.invite
      const invite = invites[key]
      if (!invite) throw new Refused(409, 'that invitation is over')
      if (body.yes !== true) return void release(key, true)
      invite.need = invite.need.filter((u) => u !== id)
      if (invite.need.length) return
      delete invites[key]
      open(invite.pair)
    },
    say() {
      const room = chat()
      const text = String(body.text ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()
      if (!text) throw new Refused(400, 'empty message')
      if (text.length > L.textMax) throw new Refused(400, 'message too long')
      const why = risky(text)
      if (why) throw new Refused(422, why)
      const p = live[id]
      p.sent = p.sent.filter((x) => t - x < 10_000)
      if (p.sent.length >= 10) throw new Refused(429, 'slow down a little')
      p.sent.push(t)
      room.log.push({ from: id, text })
      if (room.log.length > 50) room.log.shift()
      room.pair.forEach((u) => tell(u, { type: 'said', mine: u === id, text }))
    },
    question() {
      const room = chat()
      const text = nextQuestion(room.asked)
      room.asked = [...(room.asked ?? []), text].slice(-60)
      room.pair.forEach((u) => tell(u, { type: 'question', text }))
    },
    /** This person's Claude has finished. In a chat that starts the countdown, for both. */
    done() {
      const room = roomOf(id)
      if (!room) return leave(id)
      if (room.over || room.ends) return
      room.ends = t + L.goodbyeMs
      room.pair.forEach((u) => tell(u, { type: 'ending', mine: u === id, ms: L.goodbyeMs }))
    },
    leave: () => leave(id),
    rate() {
      const [room, other] = past()
      if (!room.over) throw new Refused(409, 'the chat is still open')
      me.stars = me.stars.filter((u) => u !== other)
      if (!users[other]) return
      if (body.star === true) me.stars.push(other)
      if (['Meh', 'Good', 'Great'].includes(body.rating) && !room.rated.includes(id)) {
        room.rated.push(id)
        users[other].ratings[body.rating] = (users[other].ratings[body.rating] ?? 0) + 1
      }
    },
    report() {
      const [room, other] = past()
      if (!me.blocks.includes(other)) {
        me.blocks.push(other)
        if (users[other]) users[other].reported++
        reports.push({ at: new Date(t).toISOString(), by: id, about: other, log: room.log.slice(-20) })
      }
      me.stars = me.stars.filter((u) => u !== other)
      close(body.room, 'left', id)
    },
    /** Is someone you share a star with waiting right now? */
    friend() {
      const hit = Object.keys(live).find((o) => looking(live[o]) && mutual(id, o) && !blocked(id, o))
      return { friend: hit ? users[hit].nick : '' }
    },
    erase() {
      leave(id)
      leave(id)
      delete users[id]
      for (const u of Object.values(users)) {
        u.stars = u.stars.filter((x) => x !== id)
        u.blocks = u.blocks.filter((x) => x !== id)
      }
    },
  }
  if (!Object.hasOwn(actions, action)) throw new Refused(404, 'not found')
  return actions[action]() ?? {}
}

/** When the next timer is due, so that nobody has to look before then. */
export function nextDue(state, limits = {}) {
  const L = { ...LIMITS, ...limits }
  const { live, rooms, invites } = state.now
  return Math.min(
    ...Object.values(rooms).map((r) => (r.over ? r.until : r.ends || Infinity)),
    ...Object.values(invites).map((i) => i.until),
    ...Object.values(live).map((p) => Math.min(p.seen + L.goneMs + 1, p.state === 'open' ? p.since + L.lonelyMs : Infinity)),
    Infinity,
  )
}
