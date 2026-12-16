import {
  publishCurlSnippet,
  refreshSetup,
  revokeWriteToken,
  rotateWriteToken,
  startPairing,
  type RelayStorage,
  type SetupStatus,
} from './relay-client'
import { WIDGET_RELAY_ORIGIN, relayConfigured } from './relay-config'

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

export function mountRelaySettings(
  root: HTMLElement,
  storage: RelayStorage,
): { refresh: () => Promise<void> } {
  root.replaceChildren()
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

  const pairBtn = el('button', { class: 'button', type: 'button' }, 'Start / confirm pairing')
  const refreshBtn = el('button', { class: 'button button-secondary', type: 'button' }, 'Refresh status')
  const rotateBtn = el('button', { class: 'button button-secondary', type: 'button' }, 'Rotate write token')
  const revokeBtn = el('button', { class: 'button button-secondary', type: 'button' }, 'Revoke write token')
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
      { class: 'settings-help' },
      relayConfigured()
        ? `Relay origin: ${WIDGET_RELAY_ORIGIN}`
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
  const setFeedback = (msg: string, isError = false) => {
    feedback.textContent = msg
    feedback.dataset.error = isError ? '1' : '0'
  }

  const paint = (setup: SetupStatus | null, note?: string) => {
    if (!setup) {
      status.textContent = 'Not registered with the relay yet.'
      bindingLine.textContent = ''
      tokenLine.value = ''
      curl.value = publishCurlSnippet(WIDGET_RELAY_ORIGIN || 'https://YOUR-WORKER.workers.dev', null)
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
    curl.value = publishCurlSnippet(
      WIDGET_RELAY_ORIGIN || 'https://YOUR-WORKER.workers.dev',
      setup.writeToken,
    )
    if (note) setFeedback(note)
  }

  const run = async (fn: () => Promise<SetupStatus>, okNote: string) => {
    if (busy) return
    if (!relayConfigured()) {
      setFeedback('Set WIDGET_RELAY_ORIGIN and whitelist it before pairing.', true)
      return
    }
    busy = true
    setFeedback('Working…')
    try {
      const setup = await fn()
      paint(setup, okNote)
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err), true)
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

  return {
    refresh: async () => {
      if (!relayConfigured()) return
      try {
        paint(await refreshSetup(storage), 'Status loaded.')
      } catch {
        // First launch before PUT /v1/setup is fine.
      }
    },
  }
}
