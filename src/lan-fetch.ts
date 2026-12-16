import { withRetry, type RetryOptions } from './fetch-retry'

/** Defaults used by card GETs after Android Wi-Fi handoffs. */
export const FETCH_RETRY_DEFAULTS = {
  maxAttempts: 5,
  baseDelayMs: 400,
  maxDelayMs: 8_000,
} as const

export function isRetryableFetchError(error: unknown): boolean {
  if (!(error instanceof Error)) return true
  const m = /^HTTP (\d+)/.exec(error.message)
  if (m) {
    const status = Number(m[1])
    return status === 408 || status === 425 || status === 429 || status >= 500
  }
  return true
}

export type FetchImpl = typeof fetch

/**
 * Retryable JSON GET — used for all card / public API reads.
 * Inject `fetchImpl` / `retry` in tests; POSTs must use `postJsonOnce`.
 */
export async function getJsonWithRetry<T>(
  url: string,
  opts: {
    signal?: AbortSignal
    fetchImpl?: FetchImpl
    retry?: Partial<RetryOptions>
  } = {},
): Promise<T> {
  const fetchImpl = opts.fetchImpl ?? fetch
  let hostPath: string
  try {
    const u = new URL(url)
    hostPath = `${u.port}${u.pathname}`
  } catch {
    hostPath = url.slice(-40)
  }

  return withRetry(
    async () => {
      const response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: opts.signal,
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} @${hostPath}`)
      }
      return (await response.json()) as T
    },
    {
      ...FETCH_RETRY_DEFAULTS,
      ...opts.retry,
      signal: opts.signal,
      shouldRetry: opts.retry?.shouldRetry ?? isRetryableFetchError,
    },
  )
}

/** Single-shot JSON POST — never retries (approve / complete / skip). */
export async function postJsonOnce<T>(
  url: string,
  body: unknown,
  opts: {
    signal?: AbortSignal
    fetchImpl?: FetchImpl
    timeoutMs?: number
  } = {},
): Promise<T> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const controller = opts.signal ? null : new AbortController()
  const signal = opts.signal ?? controller!.signal
  const timer =
    opts.timeoutMs && controller
      ? globalThis.setTimeout(() => controller.abort(), opts.timeoutMs)
      : null
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    return (await response.json()) as T
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer)
  }
}
