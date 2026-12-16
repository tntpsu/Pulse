/**
 * OWNER CONFIG — set after deploying `widget-relay/`.
 *
 * 1. Deploy the Worker (see widget-relay/README.md).
 * 2. Put the exact HTTPS origin here (no path, no trailing slash), e.g.
 *    `https://pulse-widget-relay.<account>.workers.dev`
 * 3. Add that SAME exact origin to app.json → permissions.network.whitelist.
 * 4. Re-pack / publish the personal widget with
 *    PULSE_WIDGET_URL=<origin>/v1/widget
 *
 * Leave empty to keep settings UI in "not configured" mode. Do not commit a
 * real production origin unless this repo is private and you intend it.
 *
 * Tests / simulator-ci may override via `VITE_WIDGET_RELAY_ORIGIN` (http://127.0.0.1
 * is allowed only in DEV / simulator-test — never pack that).
 */
export const WIDGET_RELAY_ORIGIN = 'https://pulse-widget-relay.tullaipsu.workers.dev'

export const SETUP_SECRET_KEY = 'pulse:relay:setupSecret'
export const BINDING_CODE_KEY = 'pulse:relay:binding'

export function getRelayOrigin(): string {
  const fromEnv = (import.meta.env.VITE_WIDGET_RELAY_ORIGIN as string | undefined)?.trim() ?? ''
  return fromEnv || WIDGET_RELAY_ORIGIN
}

export function relayConfigured(): boolean {
  const origin = getRelayOrigin()
  if (/^https:\/\/[^/\s]+$/.test(origin)) return true
  // Local-only override for simulator / vitest. Not valid for packaged .ehpk.
  if (
    import.meta.env.DEV &&
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
  ) {
    return true
  }
  return false
}

export function relayUrl(path: string): string {
  if (!relayConfigured()) {
    throw new Error('WIDGET_RELAY_ORIGIN is not set')
  }
  const origin = getRelayOrigin()
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`
}
