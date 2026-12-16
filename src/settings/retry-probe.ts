import { getJsonWithRetry } from '../lan-fetch'

const RETRY_LOG = '[pulse:retry]'

function log(step: string, detail = ''): void {
  // eslint-disable-next-line no-console
  console.log(`${RETRY_LOG} step=${step}${detail ? ` ${detail}` : ''}`)
}

/**
 * Simulator-only probe: hit a flaky LAN mock with getJsonWithRetry and emit
 * console markers for regression.mjs. Does not use card fetchJson (which is
 * short-circuited in simulator-test mode).
 */
export async function runRetryProbe(url: string): Promise<void> {
  log('start', `url=${url}`)
  const started = Date.now()
  try {
    const data = await getJsonWithRetry<{ ok?: boolean; hits?: number; recovered?: boolean }>(url, {
      retry: {
        maxAttempts: 6,
        baseDelayMs: 50,
        maxDelayMs: 200,
        random: () => 0.5,
      },
    })
    const ms = Date.now() - started
    log('recovered', `ok=${data.ok ? 1 : 0} hits=${data.hits ?? '?'} ms=${ms}`)
    log('done')
  } catch (err) {
    log('error', `message=${err instanceof Error ? err.message : String(err)}`)
    throw err
  }
}
