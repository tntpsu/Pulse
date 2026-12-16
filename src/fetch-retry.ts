/**
 * Bounded exponential backoff + full jitter for LAN fetches after Android
 * mobile→Wi-Fi handoffs (~2 minutes of timeouts observed).
 *
 * Safe on SDK 0.0.16 (KNOWN_QUIRKS: 0.0.14/0.0.15 can re-fire setTimeout;
 * we stay pinned ≥0.0.16). Timers are always cleared on settle/abort so a
 * cancelled retry cannot leak a callback. Callers must not overlap the same
 * logical request — this helper is one-flight per invocation.
 */

export interface RetryOptions {
  /** Total tries including the first. Default 5. */
  maxAttempts?: number
  /** Base delay before the first retry. Default 400ms. */
  baseDelayMs?: number
  /** Cap on computed delay. Default 8s. */
  maxDelayMs?: number
  /** Abort both in-flight work (if the fn honors it) and the sleep between tries. */
  signal?: AbortSignal
  /** Injected RNG for tests. Default Math.random. */
  random?: () => number
  /** Injected sleeper for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Return false to stop retrying. Default: retry all errors. */
  shouldRetry?: (error: unknown, attempt: number) => boolean
}

export function computeBackoffDelayMs(
  attemptIndex: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number,
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attemptIndex)
  const unit = random()
  const jittered = exp * (Number.isFinite(unit) ? Math.min(1, Math.max(0, unit)) : 0)
  return Math.min(maxDelayMs, Math.max(0, Math.floor(jittered)))
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    // Prefer globalThis so Node vitest (no window) and the WebView both work.
    // SDK 0.0.16 wraps these safely; do not use on 0.0.14/0.0.15 (re-fire quirk).
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      globalThis.clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function abortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError')
  }
  const err = new Error('Aborted')
  err.name = 'AbortError'
  return err
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError')
  )
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 5
  const baseDelayMs = opts.baseDelayMs ?? 400
  const maxDelayMs = opts.maxDelayMs ?? 8_000
  const random = opts.random ?? Math.random
  const sleepFn = opts.sleep ?? sleep
  const shouldRetry = opts.shouldRetry ?? (() => true)
  const signal = opts.signal

  if (maxAttempts < 1) throw new Error('maxAttempts must be >= 1')

  let lastError: unknown
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) throw abortError()
    try {
      return await fn(attempt)
    } catch (error) {
      lastError = error
      if (isAbortError(error)) throw error
      const isLast = attempt >= maxAttempts - 1
      if (isLast || !shouldRetry(error, attempt)) throw error
      const delay = computeBackoffDelayMs(attempt, baseDelayMs, maxDelayMs, random)
      await sleepFn(delay, signal)
    }
  }
  throw lastError
}
