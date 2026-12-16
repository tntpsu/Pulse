import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getJsonWithRetry, postJsonOnce } from '../src/lan-fetch'
import { isAbortError, sleep } from '../src/fetch-retry'

interface FlakyState {
  getHits: number
  postHits: number
  failRemaining: number
  hangMs: number
  maxConcurrent: number
  inFlight: number
}

function startFlakyServer(initial: Partial<FlakyState> = {}): Promise<{
  origin: string
  state: FlakyState
  close: () => Promise<void>
}> {
  const state: FlakyState = {
    getHits: 0,
    postHits: 0,
    failRemaining: initial.failRemaining ?? 3,
    hangMs: initial.hangMs ?? 0,
    maxConcurrent: 0,
    inFlight: 0,
  }

  const server: Server = createServer(async (req, res) => {
    state.inFlight++
    state.maxConcurrent = Math.max(state.maxConcurrent, state.inFlight)
    try {
      if (req.method === 'GET' && req.url?.startsWith('/status.json')) {
        state.getHits++
        if (state.hangMs > 0 && state.failRemaining > 0) {
          state.failRemaining--
          await new Promise(r => setTimeout(r, state.hangMs))
          res.destroy()
          return
        }
        if (state.failRemaining > 0) {
          state.failRemaining--
          res.writeHead(503, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: 'down' }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, hits: state.getHits }))
        return
      }
      if (req.method === 'POST' && req.url === '/write') {
        state.postHits++
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, hits: state.postHits }))
        return
      }
      res.writeHead(404)
      res.end()
    } finally {
      state.inFlight--
    }
  })

  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('bind failed'))
        return
      }
      resolve({
        origin: `http://127.0.0.1:${addr.port}`,
        state,
        close: () =>
          new Promise((res, rej) => {
            server.close(err => (err ? rej(err) : res()))
          }),
      })
    })
  })
}

describe('getJsonWithRetry against a flaky LAN server', () => {
  let close: (() => Promise<void>) | null = null

  afterEach(async () => {
    vi.useRealTimers()
    if (close) await close()
    close = null
  })

  it('retries until the server recovers within the backoff budget', async () => {
    const server = await startFlakyServer({ failRemaining: 3, hangMs: 0 })
    close = server.close
    const started = Date.now()
    const data = await getJsonWithRetry<{ ok: boolean; hits: number }>(
      `${server.origin}/status.json`,
      {
        retry: {
          maxAttempts: 5,
          baseDelayMs: 20,
          maxDelayMs: 50,
          random: () => 1,
        },
      },
    )
    const elapsed = Date.now() - started
    expect(data.ok).toBe(true)
    expect(server.state.getHits).toBeGreaterThanOrEqual(4)
    // Budget: 3 failures + delays (20+40+50) ≈ under a few hundred ms with real timers.
    expect(elapsed).toBeLessThan(5_000)
    // Single invocation never overlapped its own attempts.
    expect(server.state.maxConcurrent).toBe(1)
  })

  it('survives hung connections that eventually drop', async () => {
    const server = await startFlakyServer({ failRemaining: 2, hangMs: 30 })
    close = server.close
    const data = await getJsonWithRetry<{ ok: boolean }>(`${server.origin}/status.json`, {
      retry: { maxAttempts: 5, baseDelayMs: 10, maxDelayMs: 20, random: () => 1 },
    })
    expect(data.ok).toBe(true)
    expect(server.state.maxConcurrent).toBe(1)
  })

  it('never retries POSTs (postJsonOnce is single-shot on network errors)', async () => {
    let calls = 0
    const fetchImpl: typeof fetch = async () => {
      calls++
      throw new TypeError('Failed to fetch')
    }
    await expect(
      postJsonOnce('http://127.0.0.1:9/write', { confirm: true }, { fetchImpl }),
    ).rejects.toThrow(/Failed to fetch/)
    expect(calls).toBe(1)
  })

  it('postJsonOnce hits a live server exactly once per call', async () => {
    const server = await startFlakyServer()
    close = server.close
    await expect(
      postJsonOnce(`${server.origin}/write`, { confirm: true }),
    ).resolves.toMatchObject({ ok: true, hits: 1 })
    await expect(
      postJsonOnce(`${server.origin}/write`, { confirm: true }),
    ).resolves.toMatchObject({ ok: true, hits: 2 })
    expect(server.state.postHits).toBe(2)
    expect(server.state.getHits).toBe(0)
  })

  it('cancellation during backoff aborts and does not start further attempts', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const fetchImpl: typeof fetch = async () => {
      attempts++
      throw new TypeError('Failed to fetch')
    }
    const ctrl = new AbortController()
    const done = getJsonWithRetry('http://127.0.0.1:9/status.json', {
      signal: ctrl.signal,
      fetchImpl,
      retry: {
        maxAttempts: 5,
        baseDelayMs: 1_000,
        maxDelayMs: 1_000,
        random: () => 1,
        sleep,
      },
    })
    // Flush the first failed attempt so backoff sleep is armed, then abort.
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(0)
    await Promise.resolve()
    ctrl.abort()
    await expect(done).rejects.toSatisfy(isAbortError)
    const attemptsAtAbort = attempts
    await vi.advanceTimersByTimeAsync(5_000)
    expect(attempts).toBe(attemptsAtAbort)
    expect(attempts).toBeLessThan(5)
  })
})
