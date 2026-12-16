import { WRITE_TOKEN_TTL_MS } from './limits'

const encoder = new TextEncoder()

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  for (const b of arr) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function b64urlJson(value: unknown): string {
  return b64url(encoder.encode(JSON.stringify(value)))
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

async function sign(secret: string, payloadB64: string): Promise<string> {
  const key = await hmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64))
  return b64url(sig)
}

export async function sha256Hex(scope: string, value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`pulse-widget-relay:${scope}:${value}`),
  )
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export function randomHex(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength))
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

/** Opaque setup secret kept in Even bridge storage (not signed). */
export function mintSetupSecret(): string {
  return `pwo_${randomHex(32)}`
}

export async function bindingCodeFor(ownerSecret: string, version: number): Promise<string> {
  const h = await sha256Hex('binding-code', `${ownerSecret}:${version}`)
  return `pwb_${h.slice(0, 40)}`
}

export interface WriteTokenClaims {
  v: number // writer_version
  o: string // owner_hash
  exp: number // unix ms
}

export async function mintWriteToken(
  secret: string,
  ownerHash: string,
  writerVersion: number,
  now = Date.now(),
  ttlMs = WRITE_TOKEN_TTL_MS,
): Promise<string> {
  const claims: WriteTokenClaims = {
    v: writerVersion,
    o: ownerHash,
    exp: now + ttlMs,
  }
  const payload = b64urlJson(claims)
  const sig = await sign(secret, payload)
  return `pwr_${payload}.${sig}`
}

export async function verifyWriteToken(
  secret: string,
  token: string,
  now = Date.now(),
): Promise<WriteTokenClaims | null> {
  const m = /^pwr_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token)
  if (!m) return null
  const payload = m[1]!
  const sig = m[2]!
  const expected = await sign(secret, payload)
  if (sig !== expected) return null
  try {
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/') + '=='.slice((payload.length % 4) || 4)
    const json = new TextDecoder().decode(
      Uint8Array.from(atob(padded), c => c.charCodeAt(0)),
    )
    const claims = JSON.parse(json) as WriteTokenClaims
    if (
      typeof claims.v !== 'number' ||
      typeof claims.o !== 'string' ||
      typeof claims.exp !== 'number'
    ) {
      return null
    }
    if (claims.exp < now) return null
    return claims
  } catch {
    return null
  }
}

export function parseBearer(request: Request, prefix: 'pwo_' | 'pwr_'): string | null {
  const header = request.headers.get('authorization')
  const m = header?.match(/^Bearer (\S+)$/i)
  if (!m) return null
  const token = m[1]!
  if (prefix === 'pwo_') {
    return /^pwo_[a-f0-9]{64}$/.test(token) ? token : null
  }
  return token.startsWith('pwr_') ? token : null
}
