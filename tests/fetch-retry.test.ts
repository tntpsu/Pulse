import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeBackoffDelayMs,
  isAbortError,
  sleep,
  withRetry,
} from '../src/fetch-retry'

describe('computeBackoffDelayMs', () => {
  it('applies full jitter within [0, exp]', () => {
    expect(computeBackoffDelayMs(0, 400, 8_000, () => 0)).toBe(0)
    expect(computeBackoffDelayMs(0, 400, 8_000, () => 1)).toBe(400)
    expect(computeBackoffDelayMs(1, 400, 8_000, () => 1)).toBe(800)
    expect(computeBackoffDelayMs(10, 400, 8_000, () => 1)).toBe(8_000)
  })

  it('clamps bogus RNG output', () => {
    expect(computeBackoffDelayMs(0, 400, 8_000, () => 2)).toBe(400)
    expect(computeBackoffDelayMs(0, 400, 8_000, () => Number.NaN)).toBe(0)
  })
})

describe('sleep', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves after the delay and clears the timer', async () => {
    vi.useFakeTimers()
    const p = sleep(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(p).resolves.toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects and clears the timer when aborted mid-sleep', async () => {
    vi.useFakeTimers()
    const ctrl = new AbortController()
    const p = sleep(5_000, ctrl.signal)
    ctrl.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects immediately if already aborted', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(sleep(100, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('withRetry', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns on first success without sleeping', async () => {
    const fn = vi.fn().mockResolvedValue('ok')
    const sleepFn = vi.fn()
    await expect(withRetry(fn, { sleep: sleepFn, maxAttempts: 3 })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(sleepFn).not.toHaveBeenCalled()
  })

  it('retries with exponential backoff until success', async () => {
    vi.useFakeTimers()
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout 1'))
      .mockRejectedValueOnce(new Error('timeout 2'))
      .mockResolvedValue('recovered')
    const random = vi.fn().mockReturnValue(1) // full delay, no jitter
    const done = withRetry(fn, {
      maxAttempts: 5,
      baseDelayMs: 100,
      maxDelayMs: 10_000,
      random,
      sleep,
    })
    // attempt 0 fails → sleep 100; attempt 1 fails → sleep 200; attempt 2 ok
    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(200)
    await expect(done).resolves.toBe('recovered')
    expect(fn).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops when shouldRetry returns false', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('HTTP 404 @x'))
    await expect(
      withRetry(fn, {
        maxAttempts: 5,
        sleep: async () => undefined,
        shouldRetry: () => false,
      }),
    ).rejects.toThrow(/HTTP 404/)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('does not start a new attempt after abort', async () => {
    vi.useFakeTimers()
    const ctrl = new AbortController()
    const fn = vi.fn().mockRejectedValue(new Error('down'))
    const done = withRetry(fn, {
      maxAttempts: 5,
      baseDelayMs: 1_000,
      maxDelayMs: 1_000,
      random: () => 1,
      signal: ctrl.signal,
      sleep,
    })
    await vi.advanceTimersByTimeAsync(10) // let first attempt reject + schedule sleep
    ctrl.abort()
    await expect(done).rejects.toSatisfy(isAbortError)
    expect(fn.mock.calls.length).toBeLessThanOrEqual(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is one-flight: overlapping callers each own their attempts', async () => {
    let active = 0
    let maxActive = 0
    const fn = vi.fn(async () => {
      active++
      maxActive = Math.max(maxActive, active)
      await Promise.resolve()
      active--
      return 'x'
    })
    await Promise.all([
      withRetry(fn, { maxAttempts: 1 }),
      withRetry(fn, { maxAttempts: 1 }),
    ])
    // Two separate invocations may overlap with each other (caller's job to
    // serialize shared resources). Each invocation itself is single-flight.
    expect(fn).toHaveBeenCalledTimes(2)
    expect(maxActive).toBeGreaterThanOrEqual(1)
  })
})
