import { createServer, type Server } from 'node:http'
import worker, { type RelayEnv } from './index'
import { createLocalD1 } from './local-d1'

export interface LocalRelay {
  origin: string
  port: number
  env: RelayEnv
  close: () => Promise<void>
}

/**
 * Real HTTP server that forwards to the Worker fetch handler with an in-memory
 * D1. Used by `npm run test:relay` and simulator-ci without needing wrangler.
 * For Cloudflare-parity local runs: `npx wrangler dev --local` in widget-relay/
 * after `npx wrangler d1 migrations apply DB --local`.
 */
export async function startLocalRelay(opts: {
  port?: number
  signingKey?: string
} = {}): Promise<LocalRelay> {
  const port = opts.port ?? 0
  const signingKey = opts.signingKey ?? 'local-test-signing-key-32b!!!!!!!!'
  const { db, close: closeDb } = createLocalD1()
  const env: RelayEnv = { DB: db as never, TOKEN_SIGNING_KEY: signingKey }

  const server: Server = createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? `127.0.0.1:${port}`
      const url = new URL(req.url ?? '/', `http://${host}`)
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const body = chunks.length ? Buffer.concat(chunks) : undefined
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue
        if (Array.isArray(v)) v.forEach(item => headers.append(k, item))
        else headers.set(k, v)
      }
      const request = new Request(url, {
        method: req.method,
        headers,
        body: body && req.method !== 'GET' && req.method !== 'HEAD' ? body : undefined,
      })
      const response = await worker.fetch(request, env)
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
      const buf = Buffer.from(await response.arrayBuffer())
      res.end(buf)
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'local_server', message: String(err) }))
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind local relay')
  const origin = `http://127.0.0.1:${address.port}`

  return {
    origin,
    port: address.port,
    env,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close(err => (err ? reject(err) : resolve()))
      })
      closeDb()
    },
  }
}
