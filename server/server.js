#!/usr/bin/env node
// Runs the relay on your own computer: node server/server.js
// Settings: PORT, HOST, DATA (file for nicknames and stars)
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createHandler, readBody } from './handle.js'
import { memoryStore } from './store.js'

export function start({ port = 8787, host = '127.0.0.1', file = '', limits, holdMs, store = memoryStore({ file, limits }) } = {}) {
  const handle = createHandler({ store, limits, holdMs })
  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const { pathname } = new URL(req.url, 'http://relay')
    if (!pathname.startsWith('/v1/')) return send(404, { error: 'not found' })
    const { body, error } = await readBody(req)
    if (error) return send(error[0], { error: error[1] })
    const out = await handle({ method: req.method, action: pathname.slice(4), authorization: req.headers.authorization, address: req.socket.remoteAddress, body })
    send(out.status, out.body)
  })
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, host, () => resolve(server)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PORT, HOST, DATA = 'h2h-data.json' } = process.env
  const server = await start({ port: Number(PORT) || 8787, host: HOST || '127.0.0.1', file: DATA })
  const { address, port } = server.address()
  console.log(`h2h relay is listening on http://${address}:${port}`)
}
