import {
  BINDING_CODE_KEY,
  SETUP_SECRET_KEY,
  getRelayOrigin,
  relayConfigured,
  relayUrl,
} from './relay-config'

function mintSetupSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `pwo_${hex}`
}

export interface SetupStatus {
  bindingCode: string
  paired: boolean
  revoked: boolean
  writeToken: string | null
  writeTokenExpiresAt: number | null
  lastWidgetFetchedAt: number | null
  lastPublishAt: number | null
}

export interface RelayStorage {
  get(key: string): Promise<string>
  set(key: string, value: string): Promise<boolean>
}

async function bridgeRequest(
  method: string,
  path: string,
  setupSecret: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${setupSecret}`,
    Accept: 'application/json',
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(relayUrl(path), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export async function ensureSetupSecret(storage: RelayStorage): Promise<string> {
  const existing = await storage.get(SETUP_SECRET_KEY)
  if (/^pwo_[a-f0-9]{64}$/.test(existing)) return existing
  const minted = mintSetupSecret()
  const ok = await storage.set(SETUP_SECRET_KEY, minted)
  if (!ok) throw new Error('Could not save the setup secret to Even storage')
  return minted
}

export async function startPairing(storage: RelayStorage): Promise<SetupStatus> {
  if (!relayConfigured()) throw new Error('Set WIDGET_RELAY_ORIGIN before pairing')
  const secret = await ensureSetupSecret(storage)
  const response = await bridgeRequest('PUT', '/v1/setup', secret)
  const json = (await response.json()) as SetupStatus & { error?: string }
  if (!response.ok) throw new Error(json.error ?? `setup failed (${response.status})`)
  const saved = await storage.set(BINDING_CODE_KEY, json.bindingCode)
  if (!saved) throw new Error('Could not save the binding code')
  return json
}

export async function refreshSetup(storage: RelayStorage): Promise<SetupStatus> {
  if (!relayConfigured()) throw new Error('Set WIDGET_RELAY_ORIGIN before pairing')
  const secret = await ensureSetupSecret(storage)
  const response = await bridgeRequest('GET', '/v1/setup', secret)
  const json = (await response.json()) as SetupStatus & { error?: string }
  if (!response.ok) throw new Error(json.error ?? `setup failed (${response.status})`)
  if (json.bindingCode) await storage.set(BINDING_CODE_KEY, json.bindingCode)
  return json
}

export async function rotateWriteToken(storage: RelayStorage): Promise<SetupStatus> {
  const secret = await ensureSetupSecret(storage)
  const response = await bridgeRequest('POST', '/v1/setup/rotate', secret)
  const json = (await response.json()) as SetupStatus & { error?: string }
  if (!response.ok) throw new Error(json.error ?? `rotate failed (${response.status})`)
  return json
}

export async function revokeWriteToken(storage: RelayStorage): Promise<SetupStatus> {
  const secret = await ensureSetupSecret(storage)
  const response = await bridgeRequest('POST', '/v1/setup/revoke', secret)
  const json = (await response.json()) as SetupStatus & { error?: string }
  if (!response.ok) throw new Error(json.error ?? `revoke failed (${response.status})`)
  return json
}

export function publishCurlSnippet(origin: string, writeToken: string | null): string {
  const token = writeToken ?? 'pwr_PASTE_TOKEN_HERE'
  return `curl -sS -X POST '${origin}/v1/publish' \\
  -H 'Authorization: Bearer ${token}' \\
  -H 'Content-Type: application/json' \\
  -H 'User-Agent: Mozilla/5.0' \\
  -d '{"widget":{"title":"Pulse","card":{"items":["Pack 4","2 drafts"]},"expanded":{"items":["Pack 4","2 drafts","1 custom"]}}}'`
}

export function sampleCurlForConfiguredRelay(writeToken: string | null): string {
  return publishCurlSnippet(getRelayOrigin() || 'https://YOUR-WORKER.workers.dev', writeToken)
}
