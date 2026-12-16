import {
  publishCurlSnippet,
  refreshSetup,
  revokeWriteToken,
  rotateWriteToken,
  startPairing,
  type RelayStorage,
  type SetupStatus,
} from './relay-client'
import { BINDING_CODE_KEY, getRelayOrigin, relayConfigured } from './relay-config'

const RELAY_LOG = '[pulse:relay]'

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  if (text !== undefined) node.textContent = text
  return node
}

function logRelay(step: string, detail = ''): void {
  // eslint-disable-next-line no-console
  console.log(`${RELAY_LOG} step=${step}${detail ? ` ${detail}` : ''}`)
}

export interface RelaySettingsApi {
  refresh: () => Promise<void>
  /** Programmatic flow for simulator-test / regression.mjs (clicks the same buttons). */
  runE2E: () => Promise<void>
}

export function mountRelaySettings(
  root: HTMLElement,
  storage: RelayStorage,
): RelaySettingsApi {
  root.replaceChildren()
  const origin = getRelayOrigin()
  const title = el('h2', { class: 'settings-title' }, 'BYO widget relay')
  const status = el('p', { class: 'settings-status', id: 'relay-status' })
  const bindingLine = el('p', { class: 'settings-mono', id: 'relay-binding' })
  const tokenLine = el('textarea', {
    class: 'settings-token',
    id: 'relay-token',
    readonly: 'true',
    rows: '3',
  }) as HTMLTextAreaElement
  const curl = el('textarea', {
    class: 'settings-curl',
    id: 'relay-curl',
    readonly: 'true',
    rows: '8',
  }) as HTMLTextAreaElement
  const feedback = el('p', { class: 'settings-feedback', id: 'relay-feedback' })

  const pairBtn = el('button', { class: 'button', type: 'button', id: 'relay-pair' }, 'Start / confirm pairing')
  const refreshBtn = el('button', { class: 'button button-secondary', type: 'button', id: 'relay-refresh' }, 'Refresh status')
  const rotateBtn = el('button', { class: 'button button-secondary', type: 'button', id: 'relay-rotate' }, 'Rotate write token')
  const revokeBtn = el('button', { class: 'button button-secondary', type: 'button', id: 'relay-revoke' }, 'Revoke write token')
  const actions = el('div', { class: 'settings-actions' })
  actions.append(pairBtn, refreshBtn, rotateBtn, revokeBtn)

  const help = el(
    'p',
    { class: 'settings-help' },
    'Pairing stores a binding code in Even localStorage. Enable glasses notifications for this app so widget GETs carry X-EvenHub-Recipient-Id, then open Pulse once so the Dashboard widget can pair. Rotate invalidates the previous write token immediately.',
  )

  root.append(
    title,
    el(
      'p',
      { class: 'settings-help', id: 'relay-origin-line' },
      relayConfigured()
        ? `Relay origin: ${origin}`
        : 'Relay origin: (unset — edit src/settings/relay-config.ts, whitelist it in app.json, re-pack)',
    ),
    status,
    bindingLine,
    el('label', { class: 'settings-label' }, 'Write token'),
    tokenLine,
    el('label', { class: 'settings-label' }, 'Sample publish curl'),
    curl,
    actions,
    feedback,
    help,
  )

  let busy = false
  let lastSetup: SetupStatus | null = null
  const setFeedback = (msg: string, isError = false) => {
    feedback.textContent = msg
    feedback.dataset.error = isError ? '1' : '0'
  }

  const paint = (setup: SetupStatus | null, note?: string) => {
    lastSetup = setup
    if (!setup) {
      status.textContent = 'Not registered with the relay yet.'
      bindingLine.textContent = ''
      tokenLine.value = ''
      curl.value = publishCurlSnippet(origin || 'https://YOUR-WORKER.workers.dev', null)
      if (note) setFeedback(note)
      return
    }
    status.textContent = setup.paired
      ? setup.revoked
        ? 'Paired — write token revoked. Rotate to mint a new one.'
        : 'Paired — ready to publish.'
      : 'Waiting for recipient pairing (open the Dashboard widget once).'
    bindingLine.textContent = `binding: ${setup.bindingCode}`
    tokenLine.value = setup.writeToken ?? '(none — pair first, or rotate after revoke)'
    curl.value = publishCurlSnippet(origin || 'https://YOUR-WORKER.workers.dev', setup.writeToken)
    if (note) setFeedback(note)
  }

  const run = async (fn: () => Promise<SetupStatus>, okNote: string) => {
    if (busy) return lastSetup
    if (!relayConfigured()) {
      setFeedback('Set WIDGET_RELAY_ORIGIN and whitelist it before pairing.', true)
      return lastSetup
    }
    busy = true
    setFeedback('Working…')
    try {
      const setup = await fn()
      paint(setup, okNote)
      return setup
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err), true)
      throw err
    } finally {
      busy = false
    }
  }

  pairBtn.addEventListener('click', () => {
    void run(async () => {
      await startPairing(storage)
      return refreshSetup(storage)
    }, 'Binding saved. Confirm again after the widget has fetched once.')
  })
  refreshBtn.addEventListener('click', () => {
    void run(() => refreshSetup(storage), 'Status refreshed.')
  })
  rotateBtn.addEventListener('click', () => {
    void run(() => rotateWriteToken(storage), 'Write token rotated. Update your publisher.')
  })
  revokeBtn.addEventListener('click', () => {
    void run(() => revokeWriteToken(storage), 'Write token revoked.')
  })

  paint(null)

  const api: RelaySettingsApi = {
    refresh: async () => {
      if (!relayConfigured()) return
      try {
        paint(await refreshSetup(storage), 'Status loaded.')
      } catch {
        // First launch before PUT /v1/setup is fine.
      }
    },
    runE2E: async () => {
      if (!relayConfigured()) {
        logRelay('skip', 'reason=unconfigured')
        throw new Error('relay not configured')
      }
      logRelay('start', `origin=${origin}`)

      // 1. Pair (register + save binding) via the same button handler path.
      pairBtn.click()
      await waitFor(() => Boolean(lastSetup?.bindingCode), 'binding after pair')
      logRelay('paired-pending', `binding=${lastSetup!.bindingCode}`)

      // 2. Simulate Even widget GET with recipient id to complete pairing.
      const binding = lastSetup!.bindingCode
      const pairRes = await fetch(`${origin}/v1/widget?binding=${encodeURIComponent(binding)}`, {
        headers: {
          Accept: 'application/json',
          'X-EvenHub-Recipient-Id': 'simulator-recipient',
        },
      })
      if (!pairRes.ok) throw new Error(`widget pair GET failed: ${pairRes.status}`)
      logRelay('recipient-bound')

      // 3. Refresh status → show write token.
      refreshBtn.click()
      await waitFor(() => Boolean(lastSetup?.paired && lastSetup.writeToken), 'write token visible')
      const tokenShown = tokenLine.value.startsWith('pwr_')
      logRelay('token-shown', tokenShown ? 'ok=1' : 'ok=0')
      if (!tokenShown) throw new Error('token textarea missing pwr_ token')

      const curlHasToken = curl.value.includes(lastSetup!.writeToken!)
      const curlHasPublish = curl.value.includes('/v1/publish')
      logRelay('curl-ready', `token=${curlHasToken ? 1 : 0} publish=${curlHasPublish ? 1 : 0}`)
      if (!curlHasToken || !curlHasPublish) throw new Error('sample curl missing token or path')

      // Persist binding the way the widget manifest expects.
      await storage.set(BINDING_CODE_KEY, lastSetup!.bindingCode)

      // 4. Rotate — old token invalid, new token shown.
      const beforeRotate = lastSetup!.writeToken!
      rotateBtn.click()
      await waitFor(
        () => Boolean(lastSetup?.writeToken && lastSetup.writeToken !== beforeRotate),
        'rotated token',
      )
      logRelay('rotated', 'ok=1')

      // 5. Revoke — token cleared.
      revokeBtn.click()
      await waitFor(() => lastSetup?.revoked === true && !lastSetup.writeToken, 'revoked')
      logRelay('revoked', 'ok=1')
      logRelay('done')
    },
  }

  return api
}

function waitFor(predicate: () => boolean, label: string, timeoutMs = 8_000): Promise<void> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve()
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`timed out waiting for ${label}`))
        return
      }
      window.setTimeout(tick, 50)
    }
    tick()
  })
}
