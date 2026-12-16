#!/usr/bin/env node
/**
 * Tiny LAN mock for Android Wi-Fi recovery simulator e2e.
 * GET /status.json fails `failRemaining` times (default 3) then returns JSON.
 * POST /control {"failRemaining":N} resets the counter.
 *
 * Usage: node scripts/flaky-lan-mock.mjs [--port 8791]
 */
import { createServer } from 'node:http'

const portArg = process.argv.indexOf('--port')
const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : 8791
let failRemaining = Number(process.env.FLAKY_FAIL_REMAINING || 3)
let hits = 0

const server = createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/control') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      if (typeof body.failRemaining === 'number') failRemaining = body.failRemaining
      hits = 0
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, failRemaining }))
    } catch {
      res.writeHead(400)
      res.end()
    }
    return
  }
  if (req.method === 'GET' && (req.url === '/status.json' || req.url?.startsWith('/status.json?'))) {
    hits++
    if (failRemaining > 0) {
      failRemaining--
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'down', hits, failRemaining }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, hits, recovered: true }))
    return
  }
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
    return
  }
  res.writeHead(404)
  res.end()
})

server.listen(port, '127.0.0.1', () => {
  console.log(`FLAKY_LAN_READY http://127.0.0.1:${port}`)
})
