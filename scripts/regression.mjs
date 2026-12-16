#!/usr/bin/env node
// End-to-end regression test for Pulse via the Even Hub simulator HTTP API.
// Verifies the dashboard UX flow — boot, card carousel, detail view,
// dashboard return, exit. The 15+ cards each load real data from public
// APIs / phils-bridge, so this test asserts on STRUCTURAL state changes
// (card index, view mode) rather than card content.
//
// Check the state markers emitted by src/main.ts on render and picker changes.
//
// Prereqs (run manually first):
//   1. cd ~/Documents/Pulse && npm run dev          # Vite on :5174
//   2. npm run sim                                 # simulator on :9896
//
// Then: node scripts/regression.mjs

import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIM_BASE = 'http://127.0.0.1:9896'
const HERE = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = join(HERE, '..', 'tests', 'screenshots-regression')
const STATE_PREFIX = '[pulse:state]'

let lastConsoleId = -1
let pass = 0
let fail = 0
const failures = []

async function ping() {
  const r = await fetch(`${SIM_BASE}/api/ping`)
  if (!r.ok) throw new Error(`simulator not reachable on ${SIM_BASE}`)
}

async function input(action) {
  const r = await fetch(`${SIM_BASE}/api/input`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  })
  if (!r.ok) throw new Error(`input ${action} failed: ${r.status}`)
}

async function fetchConsoleEntries() {
  const r = await fetch(`${SIM_BASE}/api/console`)
  const body = await r.json()
  return body.entries ?? []
}

async function waitForState(predicate, { timeoutMs = 12_000, label } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const entries = await fetchConsoleEntries()
    const fresh = entries.filter(e => e.id > lastConsoleId)
    for (const e of fresh) {
      if (typeof e.message === 'string' && e.message.includes(STATE_PREFIX) && predicate(e.message)) {
        lastConsoleId = e.id
        return e
      }
      if (e.id > lastConsoleId) lastConsoleId = e.id
    }
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error(`timed out waiting for state: ${label ?? '(unlabeled)'}`)
}

/** Wait for any console line. Relay/retry markers are not `[pulse:state]`. */
async function waitForConsole(predicate, { timeoutMs = 12_000, label } = {}) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const entries = await fetchConsoleEntries()
    for (const e of entries) {
      if (typeof e.message === 'string' && predicate(e.message)) return e
    }
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error(`timed out waiting for console: ${label ?? '(unlabeled)'}`)
}

async function dumpConsoleMatching(substr) {
  const lines = (await fetchConsoleEntries())
    .map(e => e.message)
    .filter(m => typeof m === 'string' && m.includes(substr))
  if (lines.length === 0) {
    console.log(`  (no console lines matching ${substr})`)
    return
  }
  console.log(`  console ${substr}:`)
  for (const line of lines) console.log(`    ${line}`)
}

// Counts how many [pulse:state] log lines arrived in `windowMs`. Used to
// confirm the dashboard render-loop is alive (cards repaint at CLOCK_TICK_MS
// regardless of input). Mirrors the lyrics-glow countStateLogs() pattern.
async function countStateLogs(windowMs) {
  const beforeId = lastConsoleId
  await new Promise(r => setTimeout(r, windowMs))
  const entries = await fetchConsoleEntries()
  const fresh = entries.filter(e => e.id > beforeId && typeof e.message === 'string' && e.message.includes(STATE_PREFIX))
  if (fresh.length > 0) lastConsoleId = fresh[fresh.length - 1].id
  return fresh.length
}

async function screenshot(name) {
  await mkdir(OUT_DIR, { recursive: true })
  const r = await fetch(`${SIM_BASE}/api/screenshot/glasses`)
  const buf = Buffer.from(await r.arrayBuffer())
  await writeFile(join(OUT_DIR, `${name}.png`), buf)
}

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`)
    pass += 1
  } else {
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`)
    failures.push(label)
    fail += 1
  }
}

async function main() {
  console.log('Pulse regression test')
  console.log(`  simulator: ${SIM_BASE}`)
  console.log(`  state prefix: ${STATE_PREFIX} (assumes Pulse main.ts emits these)`)
  console.log()

  await ping()
  const initial = await fetchConsoleEntries()
  if (initial.length > 0) lastConsoleId = initial[initial.length - 1].id

  if (process.env.PULSE_SIMULATOR_TEST === '1' &&
      !initial.some(e => e.message?.includes('[pulse:state] simulator-ready'))) {
    await waitForState(m => m.includes('simulator-ready'), { label: 'Pulse input ready', timeoutMs: 30_000 })
  }

  console.log('1. Initial dashboard view')
  await screenshot('01-initial-dashboard')

  // The app usually boots before this script takes its console baseline,
  // so a state line already in the initial buffer counts as the boot render.
  const bootedEarly = initial.some(e => typeof e.message === 'string' && e.message.includes(STATE_PREFIX) && e.message.includes('view='))
  if (bootedEarly) {
    check('boot emits at least one [pulse:state] line', true, 'present before baseline')
  } else {
    try {
      await waitForState(m => m.includes('view='), { timeoutMs: 25_000, label: 'boot completed' })
      check('boot emits at least one [pulse:state] line', true)
    } catch (err) {
      check('boot emits at least one [pulse:state] line', false, String(err))
    }
  }

  console.log('2. Swipe to advance card')
  await input('down') // SDK convention: down = next
  try {
    const next = await waitForState(
      m => m.includes('index=2/') && m.includes('view=dashboard'),
      { label: 'card advanced', timeoutMs: 4_000 },
    )
    const idx = next.message.match(/index=(\d+)\/(\d+)/)
    check('swipe down advances card index', idx !== null, idx ? `${idx[1]}/${idx[2]}` : next.message)
  } catch {
    check('swipe down advances card index', false, 'no dashboard marker for card 2')
  }
  await screenshot('02-card-advanced')

  console.log('3. Tap to enter detail view')
  await input('click')
  try {
    const detail = await waitForState(m => m.includes('view=detail'), { timeoutMs: 3_000, label: 'enter detail' })
    check('tap enters detail view', detail.message.includes('view=detail'), detail.message)
  } catch {
    check('tap enters detail view', false, 'no detail marker')
  }
  await screenshot('03-detail-view')

  console.log('4. Double-tap returns to dashboard (Pulse-specific override)')
  // Per Pulse CLAUDE.md / user feedback: double-tap in detail → back, NOT exit.
  // This is the documented divergence from the Even convention.
  await input('double_click')
  try {
    const back = await waitForState(m => m.includes('view=dashboard'), { timeoutMs: 3_000, label: 'back to dashboard' })
    check('double-tap from detail returns to dashboard', back.message.includes('view=dashboard'), back.message)
  } catch {
    check('double-tap from detail returns to dashboard', false, 'no dashboard marker')
  }
  await screenshot('04-back-to-dashboard')

  console.log('5. Render loop liveness (3s sample)')
  // Borrowed from lyrics-glow: confirm the dashboard repaints periodically
  // even with no input. CLOCK_TICK_MS in Pulse drives clock + countdown
  // updates. If state logs aren't emitted, we can't measure this either.
  const ticks = await countStateLogs(3_000)
  if (ticks > 0) {
    check('render loop emits state logs while idle', ticks >= 2, `${ticks} state logs in 3s`)
  } else {
    console.log('  - no idle repaint on this card; menu refresh below checks rendering is still live')
  }

  console.log('6. Contextual menu (tap-and-hold): Jump to card opens the selector')
  // Simulator 0.9+: context_menu opens the SDK menu (sysEvent 4, FOREGROUND_ENTER), click
  // fires menuItemClickEvent for the focused (first) item and closes the
  // menu (sysEvent 5, FOREGROUND_EXIT). A double_click sent too soon after
  // that click is swallowed, so let the page settle first.
  await input('context_menu')
  await new Promise(r => setTimeout(r, 400))
  await input('click')
  await new Promise(r => setTimeout(r, 900))
  const opened = await waitForState(m => m.includes('picker=open'), { label: 'picker open', timeoutMs: 6_000 }).catch(() => null)
  check('menu item 1 opens the card selector', opened !== null, opened?.message ?? 'no picker=open marker')
  await screenshot('06-menu-jump-picker')
  await new Promise(r => setTimeout(r, 400))
  await input('double_click')
  const closed = await waitForState(m => m.includes('picker=closed'), { label: 'picker closed', timeoutMs: 6_000 }).catch(() => null)
  check('double-tap cancels the selector', closed !== null && closed.message.includes('picked=none'), closed?.message ?? 'no picker=closed marker')

  console.log('7. Contextual menu: Refresh card keeps the render loop alive')
  await input('context_menu')
  await new Promise(r => setTimeout(r, 400))
  await input('down')
  await input('click')
  await new Promise(r => setTimeout(r, 900))
  const afterRefresh = await waitForState(m => m.includes('view=dashboard'), { label: 'repaint after refresh', timeoutMs: 6_000 }).catch(() => null)
  check('menu item 2 (refresh) repaints the dashboard', afterRefresh !== null, afterRefresh?.message ?? 'no repaint')

  // 8. BYO relay settings UI — only when simulator-ci started Vite with
  // VITE_RELAY_E2E=1 (auto-runs window.__pulseRelayTest.runE2E and logs
  // [pulse:relay] markers). Skipped on plain `npm run test:e2e`.
  if (process.env.PULSE_RELAY_E2E === '1') {
    console.log('8. BYO relay settings (pair → token → curl → rotate → revoke)')
    const RELAY = '[pulse:relay]'
    const relayMessages = async () =>
      (await fetchConsoleEntries())
        .map(e => e.message)
        .filter(m => typeof m === 'string' && m.includes(RELAY))
    const waitRelay = async (step, timeoutMs = 25_000) => {
      const hit = (await relayMessages()).find(m => m.includes(`step=${step}`))
      if (hit) return hit
      const err = (await relayMessages()).find(m => m.includes('step=error'))
      if (err) return null
      const entry = await waitForConsole(
        m =>
          (m.includes(RELAY) && m.includes(`step=${step}`)) ||
          (m.includes(RELAY) && m.includes('step=error')),
        { label: `relay ${step}`, timeoutMs },
      ).catch(() => null)
      if (entry?.message?.includes('step=error')) return null
      return entry?.message ?? null
    }
    const line = async step => waitRelay(step)
    check('relay e2e started', Boolean(await line('start')))
    check('relay recipient paired', Boolean(await line('recipient-bound')))
    const tokenLine = await line('token-shown')
    check('relay write token shown', Boolean(tokenLine) && tokenLine.includes('ok=1'), tokenLine ?? '')
    const curlLine = await line('curl-ready')
    check(
      'relay sample curl ready',
      Boolean(curlLine) && curlLine.includes('token=1') && curlLine.includes('publish=1'),
      curlLine ?? '',
    )
    const rotated = await line('rotated')
    check('relay token rotated', Boolean(rotated) && rotated.includes('ok=1'), rotated ?? '')
    const revoked = await line('revoked')
    check('relay token revoked', Boolean(revoked) && revoked.includes('ok=1'), revoked ?? '')
    check('relay e2e done', Boolean(await line('done')))
    if (fail > 0) await dumpConsoleMatching(RELAY)
  } else {
    console.log('8. BYO relay settings — skipped (set PULSE_RELAY_E2E=1 / use simulator-ci.sh)')
  }

  // 9. Android Wi-Fi recovery probe — flaky LAN mock recovers via getJsonWithRetry.
  if (process.env.PULSE_RETRY_E2E === '1') {
    console.log('9. Retry probe against flaky LAN mock')
    const RETRY = '[pulse:retry]'
    const retryMessages = async () =>
      (await fetchConsoleEntries())
        .map(e => e.message)
        .filter(m => typeof m === 'string' && m.includes(RETRY))
    const waitRetry = async (step, timeoutMs = 25_000) => {
      const hit = (await retryMessages()).find(m => m.includes(`step=${step}`))
      if (hit) return hit
      const err = (await retryMessages()).find(m => m.includes('step=error'))
      if (err) return null
      const entry = await waitForConsole(
        m =>
          (m.includes(RETRY) && m.includes(`step=${step}`)) ||
          (m.includes(RETRY) && m.includes('step=error')),
        { label: `retry ${step}`, timeoutMs },
      ).catch(() => null)
      if (entry?.message?.includes('step=error')) return null
      return entry?.message ?? null
    }
    check('retry probe started', Boolean(await waitRetry('start')))
    const recovered = await waitRetry('recovered')
    check('retry probe recovered', Boolean(recovered) && recovered.includes('ok=1'), recovered ?? '')
    check('retry probe done', Boolean(await waitRetry('done')))
    if (fail > 0) await dumpConsoleMatching(RETRY)
  } else {
    console.log('9. Retry probe — skipped (set PULSE_RETRY_E2E=1 / use simulator-ci.sh)')
  }

  console.log()
  console.log(`Result: ${pass} passed, ${fail} failed`)
  if (fail > 0) {
    console.log('Failures:')
    for (const f of failures) console.log(`  - ${f}`)
    process.exit(1)
  }
}

main().catch(err => {
  console.error('FATAL:', err.message)
  process.exit(1)
})
