import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { mintSetupSecret } from '../src/tokens'

const schema = readFileSync(
  resolve(__dirname, '../migrations/0001_init.sql'),
  'utf8',
)

function makeDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(schema)
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          const stmt = {
            async first<T = unknown>() {
              const row = sqlite.prepare(sql).get(...values) as T | undefined
              return row ?? null
            },
            async run() {
              const info = sqlite.prepare(sql).run(...values)
              return {
                results: [] as unknown[],
                meta: { changes: Number(info.changes ?? 0) },
              }
            },
            async all<T = unknown>() {
              const results = sqlite.prepare(sql).all(...values) as T[]
              return { results, meta: { changes: 0 } }
            },
          }
          return stmt
        },
      }
    },
  }
  return { sqlite, db }
}

describe('widget-relay HTTP API', () => {
  let sqlite: DatabaseSync

  afterEach(() => {
    sqlite?.close()
  })

  async function call(
    env: { DB: ReturnType<typeof makeDb>['db']; TOKEN_SIGNING_KEY: string },
    method: string,
    path: string,
    opts: {
      token?: string
      recipient?: string
      body?: unknown
    } = {},
  ) {
    const headers: Record<string, string> = {}
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`
    if (opts.recipient) headers['X-EvenHub-Recipient-Id'] = opts.recipient
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await worker.fetch(
      new Request(`https://pulse-relay.test${path}`, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      }),
      env as never,
    )
    const json = await response.json()
    return { status: response.status, json, response }
  }

  it('registers, pairs via recipient id, publishes, and serves the widget', async () => {
    const made = makeDb()
    sqlite = made.sqlite
    const env = { DB: made.db, TOKEN_SIGNING_KEY: 'unit-test-signing-key' }
    const owner = mintSetupSecret()

    const created = await call(env, 'PUT', '/v1/setup', { token: owner })
    expect(created.status).toBe(200)
    expect(created.json.paired).toBe(false)
    expect(created.json.writeToken).toBeNull()
    const binding = created.json.bindingCode as string
    expect(binding).toMatch(/^pwb_[a-f0-9]{40}$/)

    const pair = await call(env, 'GET', `/v1/widget?binding=${binding}`, {
      recipient: 'glasses-recipient-1',
    })
    expect(pair.status).toBe(200)
    expect(pair.json.title).toBe('Pulse')

    const setup = await call(env, 'GET', '/v1/setup', { token: owner })
    expect(setup.json.paired).toBe(true)
    const writeToken = setup.json.writeToken as string
    expect(writeToken.startsWith('pwr_')).toBe(true)

    const published = await call(env, 'POST', '/v1/publish', {
      token: writeToken,
      body: {
        widget: {
          title: 'Duck Ops',
          card: { items: ['Pack 4', '2 drafts'] },
          expanded: { items: ['Pack 4', '2 drafts', '1 custom build'] },
        },
      },
    })
    expect(published.status).toBe(200)
    expect(published.json).toEqual({ widgetUpdated: true })

    const widget = await call(env, 'GET', `/v1/widget?binding=${binding}`, {
      recipient: 'glasses-recipient-1',
    })
    expect(widget.status).toBe(200)
    expect(widget.json.title).toBe('Duck Ops')
    expect(widget.json.first).toBe('Pack 4')
    expect(widget.json.second).toBe('2 drafts')
    expect(widget.json.detail3).toBe('1 custom build')
  })

  it('rotates write tokens and rejects the old one', async () => {
    const made = makeDb()
    sqlite = made.sqlite
    const env = { DB: made.db, TOKEN_SIGNING_KEY: 'unit-test-signing-key' }
    const owner = mintSetupSecret()
    const created = await call(env, 'PUT', '/v1/setup', { token: owner })
    await call(env, 'GET', `/v1/widget?binding=${created.json.bindingCode}`, {
      recipient: 'r1',
    })
    const before = await call(env, 'GET', '/v1/setup', { token: owner })
    const oldToken = before.json.writeToken as string

    const rotated = await call(env, 'POST', '/v1/setup/rotate', { token: owner })
    expect(rotated.status).toBe(200)
    const newToken = rotated.json.writeToken as string
    expect(newToken).not.toBe(oldToken)

    const rejected = await call(env, 'POST', '/v1/publish', {
      token: oldToken,
      body: { widget: { items: ['x'] } },
    })
    expect(rejected.status).toBe(401)

    const ok = await call(env, 'POST', '/v1/publish', {
      token: newToken,
      body: { widget: { items: ['ok'] } },
    })
    expect(ok.status).toBe(200)
  })

  it('revokes write access until rotate clears the flag', async () => {
    const made = makeDb()
    sqlite = made.sqlite
    const env = { DB: made.db, TOKEN_SIGNING_KEY: 'unit-test-signing-key' }
    const owner = mintSetupSecret()
    const created = await call(env, 'PUT', '/v1/setup', { token: owner })
    await call(env, 'GET', `/v1/widget?binding=${created.json.bindingCode}`, {
      recipient: 'r2',
    })
    const setup = await call(env, 'GET', '/v1/setup', { token: owner })
    const token = setup.json.writeToken as string

    const revoked = await call(env, 'POST', '/v1/setup/revoke', { token: owner })
    expect(revoked.json.revoked).toBe(true)
    expect(revoked.json.writeToken).toBeNull()

    const rejected = await call(env, 'POST', '/v1/publish', {
      token,
      body: { widget: { items: ['nope'] } },
    })
    expect(rejected.status).toBe(401)
  })

  it('rate-limits publish to once per 60s', async () => {
    const made = makeDb()
    sqlite = made.sqlite
    const env = { DB: made.db, TOKEN_SIGNING_KEY: 'unit-test-signing-key' }
    const owner = mintSetupSecret()
    const created = await call(env, 'PUT', '/v1/setup', { token: owner })
    await call(env, 'GET', `/v1/widget?binding=${created.json.bindingCode}`, {
      recipient: 'r3',
    })
    const setup = await call(env, 'GET', '/v1/setup', { token: owner })
    const token = setup.json.writeToken as string

    expect(
      (
        await call(env, 'POST', '/v1/publish', {
          token,
          body: { widget: { items: ['a'] } },
        })
      ).status,
    ).toBe(200)
    const limited = await call(env, 'POST', '/v1/publish', {
      token,
      body: { widget: { items: ['b'] } },
    })
    expect(limited.status).toBe(429)
    expect(limited.json.error).toBe('rate_limited')
  })

  it('rejects oversized card lists on publish', async () => {
    const made = makeDb()
    sqlite = made.sqlite
    const env = { DB: made.db, TOKEN_SIGNING_KEY: 'unit-test-signing-key' }
    const owner = mintSetupSecret()
    const created = await call(env, 'PUT', '/v1/setup', { token: owner })
    await call(env, 'GET', `/v1/widget?binding=${created.json.bindingCode}`, {
      recipient: 'r4',
    })
    const setup = await call(env, 'GET', '/v1/setup', { token: owner })
    const bad = await call(env, 'POST', '/v1/publish', {
      token: setup.json.writeToken as string,
      body: { widget: { items: ['1', '2', '3', '4', '5'] } },
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error).toBe('invalid_items')
  })
})
