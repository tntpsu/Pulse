import { describe, expect, it } from 'vitest'
import {
  mintSetupSecret,
  mintWriteToken,
  verifyWriteToken,
} from '../src/tokens'

const SECRET = 'test-signing-key-at-least-16-chars'

describe('write tokens', () => {
  it('round-trips a signed token', async () => {
    const now = 1_700_000_000_000
    const token = await mintWriteToken(SECRET, 'ownerhash', 3, now, 60_000)
    expect(token.startsWith('pwr_')).toBe(true)
    const claims = await verifyWriteToken(SECRET, token, now + 1_000)
    expect(claims).toEqual({ v: 3, o: 'ownerhash', exp: now + 60_000 })
  })

  it('rejects expired tokens', async () => {
    const now = 1_700_000_000_000
    const token = await mintWriteToken(SECRET, 'ownerhash', 0, now, 1_000)
    expect(await verifyWriteToken(SECRET, token, now + 5_000)).toBeNull()
  })

  it('rejects tampered payloads', async () => {
    const token = await mintWriteToken(SECRET, 'ownerhash', 0, Date.now())
    const [payload, sig] = token.slice(4).split('.')
    const tampered = `pwr_${payload!.slice(0, -1)}x.${sig}`
    expect(await verifyWriteToken(SECRET, tampered)).toBeNull()
  })

  it('rejects wrong signing key', async () => {
    const token = await mintWriteToken(SECRET, 'ownerhash', 0, Date.now())
    expect(await verifyWriteToken('other-signing-key-xxxxx', token)).toBeNull()
  })
})

describe('setup secret', () => {
  it('mints pwo_ + 64 hex chars', () => {
    expect(mintSetupSecret()).toMatch(/^pwo_[a-f0-9]{64}$/)
  })
})
