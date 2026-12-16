/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DUCK_OPS_URL?: string
  readonly VITE_PHILS_BRIDGE_URL?: string
  readonly VITE_WEATHER_LAT?: string
  readonly VITE_WEATHER_LON?: string
  readonly VITE_WEATHER_CITY?: string
  readonly VITE_NHL_TEAM_ABBREV?: string
  /** Test/simulator override for the BYO relay origin (http://127.0.0.1 allowed in DEV). */
  readonly VITE_WIDGET_RELAY_ORIGIN?: string
  /** When "1" in DEV, auto-run the relay settings e2e harness on boot. */
  readonly VITE_RELAY_E2E?: string
  /** Flaky LAN mock URL for Android retry simulator e2e (e.g. http://127.0.0.1:8791/status.json). */
  readonly VITE_RETRY_PROBE_URL?: string
  /** When "1" in DEV, auto-run the retry probe against VITE_RETRY_PROBE_URL. */
  readonly VITE_RETRY_E2E?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare const __APP_VERSION__: string
