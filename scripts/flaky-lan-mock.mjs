#!/usr/bin/env node
/**
 * Tiny LAN mock for Android Wi-Fi recovery simulator e2e.
 * GET /status.json fails `failRemaining` times (default 3) then returns JSON.
 * POST /control {"failRemaining":N} resets the counter.
 *
 * Browser/WebKit fetches from the simulator origin need CORS headers; without
 * Access-Control-Allow-Origin the retry probe fails with "Load failed".
 *
 * Usage: node scripts/flaky-lan-mock.mjs [--port 8791]
 */
import { createServer } from 'node:http'

const portArg = process.argv.indexOf('--port')
const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : 8791
let failRemaining = Number(process.env.FLAKY_FAIL_REMAINING || 3)
let hits = 0

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Accept, Content-Type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
}

function send(res, status, body) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, {
    ...cors,
    ...(payload ? { 'content-type': 'application/json' } : {}),
  })
  res.end(payload)
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    send(res, 204)
    return
  }
  if (req.method === 'POST' && req.url === '/control') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      if (typeof body.failRemaining === 'number') failRemaining = body.failRemaining
      hits = 0
      send(res, 200, { ok: true, failRemaining })
    } catch {
      send(res, 400, { error: 'invalid_json' })
    }
    return
  }
  if (req.method === 'GET' && (req.url === '/status.json' || req.url?.startsWith('/status.json?'))) {
    hits++
    if (failRemaining > 0) {
      failRemaining--
      send(res, 503, { error: 'down', hits, failRemaining })
      return
    }
    send(res, 200, { ok: true, hits, recovered: true })
    return
  }
  if (req.method === 'GET' && req.url === '/health') {
    send(res, 200, { ok: true })
    return
  }
  send(res, 404, { error: 'not_found' })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`FLAKY_LAN_READY http://127.0.0.1:${port}`)
})
