import { MAX_BODY_BYTES, PUBLISH_MIN_INTERVAL_MS, WRITE_TOKEN_TTL_MS } from './limits'
import {
  bindingCodeFor,
  mintWriteToken,
  parseBearer,
  sha256Hex,
  verifyWriteToken,
} from './tokens'
import {
  parseWidgetPayload,
  renderWidgetResponse,
  ValidateError,
  type StoredWidget,
} from './validate'

export interface RelayEnv {
  DB: D1Database
  TOKEN_SIGNING_KEY: string
}

interface AccountRow {
  id: number
  owner_hash: string
  binding_hash: string
  binding_version: number
  recipient_hash: string | null
  writer_version: number
  revoked: number
  widget_json: string | null
  created_at: number
  last_publish_at: number | null
  last_widget_fetch_at: number | null
}

const ACCOUNT_COLS =
  'id, owner_hash, binding_hash, binding_version, recipient_hash, writer_version, revoked, widget_json, created_at, last_publish_at, last_widget_fetch_at'

const cors: Record<string, string> = {
  'access-control-allow-origin': '*',
  // Settings UI sends Authorization. Simulator pairing GET sends the same
  // X-EvenHub-Recipient-Id header Even Hub attaches on dashboard widget fetches.
  'access-control-allow-headers':
    'Authorization, Content-Type, Accept, X-EvenHub-Recipient-Id',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
  'access-control-max-age': '86400',
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code)
  }
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...cors,
      ...extra,
    },
  })
}

async function readJson(request: Request): Promise<unknown> {
  if (!request.body) throw new ApiError(400, 'invalid_json')
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength
      if (size > MAX_BODY_BYTES) {
        await reader.cancel()
        throw new ApiError(413, 'body_too_large')
      }
      text += decoder.decode(part.value, { stream: true })
    }
    text += decoder.decode()
    return JSON.parse(text)
  } catch (err) {
    if (err instanceof ApiError) throw err
    throw new ApiError(400, 'invalid_json')
  } finally {
    reader.releaseLock()
  }
}

async function recipientHash(request: Request): Promise<string | null> {
  const id = request.headers.get('x-evenhub-recipient-id')
  if (!id) return null
  if (!/^[\x21-\x7e]{1,256}$/.test(id)) throw new ApiError(400, 'invalid_recipient')
  return sha256Hex('recipient', id)
}

async function requireSigningKey(env: RelayEnv): Promise<string> {
  const key = env.TOKEN_SIGNING_KEY?.trim()
  if (!key || key.length < 16) throw new ApiError(500, 'misconfigured')
  return key
}

async function accountByOwner(
  db: D1Database,
  ownerHash: string,
): Promise<AccountRow | null> {
  return db
    .prepare(`SELECT ${ACCOUNT_COLS} FROM accounts WHERE owner_hash = ?`)
    .bind(ownerHash)
    .first<AccountRow>()
}

async function setupResponse(
  env: RelayEnv,
  ownerSecret: string,
  account: AccountRow,
  now: number,
) {
  const signingKey = await requireSigningKey(env)
  const bindingCode = await bindingCodeFor(ownerSecret, account.binding_version)
  const paired = account.recipient_hash !== null
  const writeToken =
    paired && !account.revoked
      ? await mintWriteToken(signingKey, account.owner_hash, account.writer_version, now)
      : null
  return {
    bindingCode,
    paired,
    revoked: account.revoked === 1,
    writeToken,
    writeTokenExpiresAt: writeToken && paired ? now + WRITE_TOKEN_TTL_MS : null,
    lastWidgetFetchedAt: account.last_widget_fetch_at,
    lastPublishAt: account.last_publish_at,
  }
}

async function handleSetupPut(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const ownerSecret = parseBearer(request, 'pwo_')
  if (!ownerSecret) throw new ApiError(401, 'unauthorized')
  const ownerHash = await sha256Hex('owner', ownerSecret)
  let account = await accountByOwner(env.DB, ownerHash)
  if (!account) {
    const binding = await bindingCodeFor(ownerSecret, 0)
    const bindingHash = await sha256Hex('binding', binding)
    account =
      (await env.DB.prepare(
        `INSERT INTO accounts(owner_hash, binding_hash, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(owner_hash) DO NOTHING
         RETURNING ${ACCOUNT_COLS}`,
      )
        .bind(ownerHash, bindingHash, now)
        .first<AccountRow>()) ?? (await accountByOwner(env.DB, ownerHash))
  }
  if (!account) throw new ApiError(500, 'setup_failed')
  return json(await setupResponse(env, ownerSecret, account, now))
}

async function handleSetupGet(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const ownerSecret = parseBearer(request, 'pwo_')
  if (!ownerSecret) throw new ApiError(401, 'unauthorized')
  const ownerHash = await sha256Hex('owner', ownerSecret)
  const account = await accountByOwner(env.DB, ownerHash)
  if (!account) throw new ApiError(404, 'setup_required')
  return json(await setupResponse(env, ownerSecret, account, now))
}

async function handleRotate(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const ownerSecret = parseBearer(request, 'pwo_')
  if (!ownerSecret) throw new ApiError(401, 'unauthorized')
  const ownerHash = await sha256Hex('owner', ownerSecret)
  const account = await accountByOwner(env.DB, ownerHash)
  if (!account) throw new ApiError(404, 'setup_required')
  if (!account.recipient_hash) throw new ApiError(409, 'pairing_required')
  const updated = await env.DB.prepare(
    `UPDATE accounts
     SET writer_version = writer_version + 1, revoked = 0, last_publish_at = NULL
     WHERE owner_hash = ? AND writer_version = ? AND recipient_hash IS NOT NULL
     RETURNING ${ACCOUNT_COLS}`,
  )
    .bind(ownerHash, account.writer_version)
    .first<AccountRow>()
  if (!updated) throw new ApiError(409, 'settings_changed')
  return json(await setupResponse(env, ownerSecret, updated, now))
}

async function handleRevoke(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const ownerSecret = parseBearer(request, 'pwo_')
  if (!ownerSecret) throw new ApiError(401, 'unauthorized')
  const ownerHash = await sha256Hex('owner', ownerSecret)
  const account = await accountByOwner(env.DB, ownerHash)
  if (!account) throw new ApiError(404, 'setup_required')
  const updated = await env.DB.prepare(
    `UPDATE accounts
     SET revoked = 1, writer_version = writer_version + 1
     WHERE owner_hash = ?
     RETURNING ${ACCOUNT_COLS}`,
  )
    .bind(ownerHash)
    .first<AccountRow>()
  if (!updated) throw new ApiError(409, 'settings_changed')
  return json(await setupResponse(env, ownerSecret, updated, now))
}

async function handleRebind(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const ownerSecret = parseBearer(request, 'pwo_')
  if (!ownerSecret) throw new ApiError(401, 'unauthorized')
  const ownerHash = await sha256Hex('owner', ownerSecret)
  const account = await accountByOwner(env.DB, ownerHash)
  if (!account) throw new ApiError(404, 'setup_required')
  const nextVersion = account.binding_version + 1
  const nextBinding = await bindingCodeFor(ownerSecret, nextVersion)
  const nextHash = await sha256Hex('binding', nextBinding)
  const updated = await env.DB.prepare(
    `UPDATE accounts
     SET binding_hash = ?, binding_version = ?, recipient_hash = NULL
     WHERE owner_hash = ? AND binding_version = ?
     RETURNING ${ACCOUNT_COLS}`,
  )
    .bind(nextHash, nextVersion, ownerHash, account.binding_version)
    .first<AccountRow>()
  if (!updated) throw new ApiError(409, 'settings_changed')
  return json(await setupResponse(env, ownerSecret, updated, now))
}

async function handlePublish(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const token = parseBearer(request, 'pwr_')
  if (!token) throw new ApiError(401, 'unauthorized')
  const signingKey = await requireSigningKey(env)
  const claims = await verifyWriteToken(signingKey, token, now)
  if (!claims) throw new ApiError(401, 'unauthorized')
  const account = await accountByOwner(env.DB, claims.o)
  if (
    !account ||
    account.revoked === 1 ||
    account.writer_version !== claims.v ||
    !account.recipient_hash
  ) {
    throw new ApiError(401, 'unauthorized')
  }

  // Validate before rate-limiting so malformed publishes return 400 and do
  // not burn the 60s write slot.
  const body = await readJson(request)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'invalid_fields')
  }
  const record = body as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (key !== 'widget') throw new ApiError(400, 'invalid_fields')
  }
  if (record.widget === undefined) throw new ApiError(400, 'invalid_fields')

  let stored: StoredWidget
  try {
    stored = parseWidgetPayload(record.widget)
  } catch (err) {
    if (err instanceof ValidateError) throw new ApiError(400, err.code)
    throw err
  }

  if (
    account.last_publish_at !== null &&
    now - account.last_publish_at < PUBLISH_MIN_INTERVAL_MS
  ) {
    throw new ApiError(429, 'rate_limited')
  }

  const prev = account.widget_json
  const next = JSON.stringify(stored)
  const widgetUpdated = prev !== next
  await env.DB.prepare(
    `UPDATE accounts SET widget_json = ?, last_publish_at = ? WHERE id = ?`,
  )
    .bind(next, now, account.id)
    .run()

  return json({ widgetUpdated })
}

async function handleWidgetGet(request: Request, env: RelayEnv, now: number): Promise<Response> {
  const url = new URL(request.url)
  const binding = url.searchParams.get('binding')
  if (!binding || !/^pwb_[a-f0-9]{40}$/.test(binding)) {
    throw new ApiError(400, 'invalid_binding')
  }
  const bindingHash = await sha256Hex('binding', binding)
  const account = await env.DB.prepare(
    `SELECT ${ACCOUNT_COLS} FROM accounts WHERE binding_hash = ?`,
  )
    .bind(bindingHash)
    .first<AccountRow>()
  if (!account) throw new ApiError(404, 'unknown_binding')

  const recip = await recipientHash(request)
  if (recip) {
    if (account.recipient_hash === null) {
      const claimed = await env.DB.prepare(
        `UPDATE accounts SET recipient_hash = ?
         WHERE id = ? AND recipient_hash IS NULL
           AND NOT EXISTS (SELECT 1 FROM accounts WHERE recipient_hash = ?)
         RETURNING ${ACCOUNT_COLS}`,
      )
        .bind(recip, account.id, recip)
        .first<AccountRow>()
      if (!claimed) throw new ApiError(409, 'binding_conflict')
    } else if (account.recipient_hash !== recip) {
      throw new ApiError(409, 'binding_conflict')
    }
  }

  await env.DB.prepare(`UPDATE accounts SET last_widget_fetch_at = ? WHERE id = ?`)
    .bind(now, account.id)
    .run()

  let stored: StoredWidget | null = null
  if (account.widget_json) {
    try {
      stored = JSON.parse(account.widget_json) as StoredWidget
    } catch {
      stored = null
    }
  }
  return json(renderWidgetResponse(stored))
}

/** Empty notifications poll so Even can attach X-EvenHub-Recipient-Id. */
async function handleNotifications(request: Request): Promise<Response> {
  const recip = request.headers.get('x-evenhub-recipient-id')
  if (!recip) throw new ApiError(400, 'invalid_recipient')
  return json({ notification: { available: false } })
}

export default {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors })
    }
    const url = new URL(request.url)
    const now = Date.now()
    // eslint-disable-next-line no-console
    console.log(`[req] ${request.method} ${url.pathname}`)
    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        return json({ ok: true })
      }
      if (url.pathname === '/v1/setup' && request.method === 'PUT') {
        return await handleSetupPut(request, env, now)
      }
      if (url.pathname === '/v1/setup' && request.method === 'GET') {
        return await handleSetupGet(request, env, now)
      }
      if (url.pathname === '/v1/setup/rotate' && request.method === 'POST') {
        return await handleRotate(request, env, now)
      }
      if (url.pathname === '/v1/setup/revoke' && request.method === 'POST') {
        return await handleRevoke(request, env, now)
      }
      if (url.pathname === '/v1/setup/rebind' && request.method === 'POST') {
        return await handleRebind(request, env, now)
      }
      if (url.pathname === '/v1/publish' && request.method === 'POST') {
        return await handlePublish(request, env, now)
      }
      if (url.pathname === '/v1/widget' && request.method === 'GET') {
        return await handleWidgetGet(request, env, now)
      }
      if (url.pathname === '/v1/notifications' && request.method === 'POST') {
        return await handleNotifications(request)
      }
      throw new ApiError(404, 'not_found')
    } catch (err) {
      if (err instanceof ApiError) return json({ error: err.code }, err.status)
      // eslint-disable-next-line no-console
      console.error(err)
      return json({ error: 'internal' }, 500)
    }
  },
}
