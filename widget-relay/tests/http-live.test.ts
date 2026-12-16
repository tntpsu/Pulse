import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mintSetupSecret, mintWriteToken, sha256Hex } from '../src/tokens'
import { startLocalRelay, type LocalRelay } from '../src/local-server'
import { pngBase64 } from './png-fixture'

const RESPONSE_KEYS = [
  'title',
  'first',
  'second',
  'third',
  'fourth',
  'detailTitle',
  'detail1',
  'detail2',
  'detail3',
  'detail4',
  'detail5',
  'detail6',
  'detail7',
] as const

const manifest = JSON.parse(
  readFileSync(resolve(__dirname, '../../widget/manifest.json'), 'utf8'),
) as {
  data: { responseMap: Record<string, string> }
  bindings: Record<string, { from: string }>
  defaultData: { response: Record<string, string> }
}

describe('local relay over real HTTP', () => {
  let relay: LocalRelay
  const signingKey = 'http-live-signing-key-32bytes!!!!'

  beforeAll(async () => {
    relay = await startLocalRelay({ signingKey })
  })

  afterAll(async () => {
    await relay.close()
  })

  async function call(
    method: string,
    path: string,
    opts: { token?: string; recipient?: string; body?: unknown } = {},
  ) {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`
    if (opts.recipient) headers['X-EvenHub-Recipient-Id'] = opts.recipient
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(`${relay.origin}${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    })
    const json = await response.json()
    return { status: response.status, json }
  }

  function assertWidgetShape(body: Record<string, unknown>) {
    for (const key of RESPONSE_KEYS) {
      expect(body).toHaveProperty(key)
      expect(typeof body[key]).toBe('string')
    }
    // Manifest responseMap keys must resolve from this payload.
    for (const [mapped, path] of Object.entries(manifest.data.responseMap)) {
      const jsonKey = path.replace(/^\$\./, '')
      expect(RESPONSE_KEYS.includes(jsonKey as (typeof RESPONSE_KEYS)[number])).toBe(true)
      expect(body).toHaveProperty(jsonKey)
      expect(manifest.bindings[mapped]?.from).toBe(`data.${mapped}`)
    }
  }

  it('health responds', async () => {
    const r = await call('GET', '/health')
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(true)
  })

  it('allows browser preflight for setup auth and recipient pairing', async () => {
    const setup = await fetch(`${relay.origin}/v1/setup`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5174',
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'authorization,accept',
      },
    })
    expect(setup.status).toBe(204)
    const setupAllow = (setup.headers.get('access-control-allow-headers') ?? '').toLowerCase()
    expect(setupAllow).toContain('authorization')
    expect(setupAllow).toContain('accept')

    const widget = await fetch(`${relay.origin}/v1/widget?binding=pwb_test`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5174',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'accept,x-evenhub-recipient-id',
      },
    })
    expect(widget.status).toBe(204)
    const widgetAllow = (widget.headers.get('access-control-allow-headers') ?? '').toLowerCase()
    expect(widgetAllow).toContain('x-evenhub-recipient-id')
    expect(widget.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('full setup → pair → publish → rotate → revoke over HTTP', async () => {
    const owner = mintSetupSecret()

    const created = await call('PUT', '/v1/setup', { token: owner })
    expect(created.status).toBe(200)
    expect(created.json.paired).toBe(false)
    expect(created.json.writeToken).toBeNull()
    const binding = created.json.bindingCode as string
    expect(binding).toMatch(/^pwb_[a-f0-9]{40}$/)

    // Without recipient: still serves empty widget (binding-only route).
    const unbound = await call('GET', `/v1/widget?binding=${binding}`)
    expect(unbound.status).toBe(200)
    assertWidgetShape(unbound.json as Record<string, unknown>)
    expect(unbound.json.title).toBe('Pulse')

    // Pair with recipient id.
    const pairedGet = await call('GET', `/v1/widget?binding=${binding}`, {
      recipient: 'sim-recipient-1',
    })
    expect(pairedGet.status).toBe(200)

    const setup = await call('GET', '/v1/setup', { token: owner })
    expect(setup.json.paired).toBe(true)
    const writeToken = setup.json.writeToken as string
    expect(writeToken.startsWith('pwr_')).toBe(true)

    // Valid publish.
    const published = await call('POST', '/v1/publish', {
      token: writeToken,
      body: {
        widget: {
          title: 'Duck Ops',
          card: { items: ['Pack 4', '2 drafts'] },
          expanded: { items: ['Pack 4', '2 drafts', '1 custom', 'line4', 'line5'] },
        },
      },
    })
    expect(published.status).toBe(200)
    expect(published.json.widgetUpdated).toBe(true)

    const withRecipient = await call('GET', `/v1/widget?binding=${binding}`, {
      recipient: 'sim-recipient-1',
    })
    expect(withRecipient.status).toBe(200)
    assertWidgetShape(withRecipient.json as Record<string, unknown>)
    expect(withRecipient.json.title).toBe('Duck Ops')
    expect(withRecipient.json.first).toBe('Pack 4')
    expect(withRecipient.json.detail5).toBe('line5')

    const withoutRecipient = await call('GET', `/v1/widget?binding=${binding}`)
    expect(withoutRecipient.status).toBe(200)
    expect(withoutRecipient.json.first).toBe('Pack 4')

    // Oversize text item.
    const oversize = await call('POST', '/v1/publish', {
      token: writeToken,
      body: { widget: { items: ['x'.repeat(513)] } },
    })
    expect(oversize.status).toBe(400)
    expect(oversize.json.error).toBe('invalid_text')

    // Too many card items.
    const tooMany = await call('POST', '/v1/publish', {
      token: writeToken,
      body: { widget: { items: ['1', '2', '3', '4', '5'] } },
    })
    expect(tooMany.status).toBe(400)
    expect(tooMany.json.error).toBe('invalid_items')

    // >100px PNG rejected.
    const bigPng = await call('POST', '/v1/publish', {
      token: writeToken,
      body: {
        widget: {
          card: {
            layout: 'thumbnails',
            items: [{ text: 'icon', image: pngBase64(101, 101) }],
          },
          expanded: { items: ['icon'] },
        },
      },
    })
    expect(bigPng.status).toBe(400)
    expect(bigPng.json.error).toBe('invalid_thumbnail')

    // Valid small PNG accepted (clears rate limit by using rotate path below
    // after waiting — publish is rate-limited; rotate then publish again).
    // First rotate to clear last_publish_at and get a fresh token window...
    // Actually rotate clears last_publish_at. Use that before the next good publish.
    const rotated = await call('POST', '/v1/setup/rotate', { token: owner })
    expect(rotated.status).toBe(200)
    const newToken = rotated.json.writeToken as string
    expect(newToken).not.toBe(writeToken)

    const oldRejected = await call('POST', '/v1/publish', {
      token: writeToken,
      body: { widget: { items: ['stale'] } },
    })
    expect(oldRejected.status).toBe(401)

    const okPng = await call('POST', '/v1/publish', {
      token: newToken,
      body: {
        widget: {
          card: {
            layout: 'thumbnails',
            items: [{ text: 'ok', image: pngBase64(32, 32) }],
          },
          expanded: { items: ['ok'] },
        },
      },
    })
    expect(okPng.status).toBe(200)

    // Bad token.
    const bad = await call('POST', '/v1/publish', {
      token: 'pwr_notavalidtoken.sig',
      body: { widget: { items: ['x'] } },
    })
    expect(bad.status).toBe(401)

    // Expired token (signed with the same key, past exp). writer_version=1 after rotate.
    const ownerHash = await sha256Hex('owner', owner)
    const expiredToken = await mintWriteToken(
      signingKey,
      ownerHash,
      1,
      Date.now() - 120_000,
      1_000,
    )
    const expiredRes = await call('POST', '/v1/publish', {
      token: expiredToken,
      body: { widget: { items: ['expired'] } },
    })
    expect(expiredRes.status).toBe(401)

    // Revoke.
    const revoked = await call('POST', '/v1/setup/revoke', { token: owner })
    expect(revoked.status).toBe(200)
    expect(revoked.json.revoked).toBe(true)
    expect(revoked.json.writeToken).toBeNull()

    const afterRevoke = await call('POST', '/v1/publish', {
      token: newToken,
      body: { widget: { items: ['nope'] } },
    })
    expect(afterRevoke.status).toBe(401)
  })
})
