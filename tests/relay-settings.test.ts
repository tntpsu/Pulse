import { describe, expect, it } from 'vitest'
import { publishCurlSnippet } from '../src/settings/relay-client'
import { relayConfigured, relayUrl } from '../src/settings/relay-config'

describe('relay settings helpers', () => {
  it('reports unconfigured origin by default', () => {
    expect(relayConfigured()).toBe(false)
    expect(() => relayUrl('/v1/setup')).toThrow(/WIDGET_RELAY_ORIGIN/)
  })

  it('builds a curl snippet with the write token', () => {
    const snippet = publishCurlSnippet('https://pulse-relay.test', 'pwr_abc.def')
    expect(snippet).toContain("POST 'https://pulse-relay.test/v1/publish'")
    expect(snippet).toContain('Bearer pwr_abc.def')
    expect(snippet).toContain('"title":"Pulse"')
  })
})
