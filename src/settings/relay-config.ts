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
 */
export const WIDGET_RELAY_ORIGIN = ''

export const SETUP_SECRET_KEY = 'pulse:relay:setupSecret'
export const BINDING_CODE_KEY = 'pulse:relay:binding'

export function relayConfigured(): boolean {
  return /^https:\/\/[^/\s]+$/.test(WIDGET_RELAY_ORIGIN)
}

export function relayUrl(path: string): string {
  if (!relayConfigured()) {
    throw new Error('WIDGET_RELAY_ORIGIN is not set')
  }
  return `${WIDGET_RELAY_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
}
