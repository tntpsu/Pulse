import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { publishCurlSnippet } from '../src/settings/relay-client'
import { WIDGET_RELAY_ORIGIN, getRelayOrigin, relayConfigured, relayUrl } from '../src/settings/relay-config'

describe('relay settings helpers', () => {
  it('uses the deployed relay origin by default', () => {
    expect(WIDGET_RELAY_ORIGIN).toBe('https://pulse-widget-relay.tullaipsu.workers.dev')
    expect(getRelayOrigin()).toBe(WIDGET_RELAY_ORIGIN)
    expect(relayConfigured()).toBe(true)
    expect(relayUrl('/v1/setup')).toBe(`${WIDGET_RELAY_ORIGIN}/v1/setup`)
  })

  it('whitelists the same relay origin in app.json', () => {
    const app = JSON.parse(readFileSync('app.json', 'utf8')) as {
      permissions: Array<{ name: string; whitelist?: string[] }>
    }
    const network = app.permissions.find(p => p.name === 'network')
    expect(network?.whitelist).toContain(WIDGET_RELAY_ORIGIN)
  })

  it('builds a curl snippet with the write token', () => {
    const snippet = publishCurlSnippet('https://pulse-relay.test', 'pwr_abc.def')
    expect(snippet).toContain("POST 'https://pulse-relay.test/v1/publish'")
    expect(snippet).toContain('Bearer pwr_abc.def')
    expect(snippet).toContain('"title":"Pulse"')
  })
})
