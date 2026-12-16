import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { createWidgetFeed, formatDuckOps, unavailable } from '../scripts/widget-feed.mjs'

const status = {
  generatedAt: new Date().toISOString(), ducksToPackToday: 0,
  postAgent: { draft: 1, published: 2, unknown: 0 },
  customBuilds: [
    { name: 'Blue Jeep duck', quantity: 2 }, { name: 'Green Jeep duck', quantity: 1 },
    { name: 'Red duck', quantity: 1 },
  ],
  pendingApprovals: [{ publishToken: 'never forwarded' }],
}
it('reports zero, bounded builds, post counts, and no upstream tokens', () => {
  const out = formatDuckOps(status)
  expect(out.title).toBe('Duck Ops')
  expect(out.first).toBe('Pack today: 0')
  expect(out.second).toBe('Posts: 1 draft / 2 live')
  expect(out.detail4).toContain('2x Blue Jeep duck')
  expect(out.detail6).toContain('+1 more')
  expect(JSON.stringify(out)).not.toContain('never forwarded')
})
it('does not show stale or malformed data as fresh', () => {
  expect(formatDuckOps({ ...status, generatedAt: '2000-01-01' }).first).toMatch(/stale/)
  expect(formatDuckOps({ ...status, ducksToPackToday: -1 })).toEqual(unavailable)
})
it('serves only a GET snapshot and shows failures instead of cached live-looking data', async () => {
  const fetchImpl = vi.fn().mockRejectedValue(new Error('private details'))
  const server = createWidgetFeed({ fetchImpl }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}`
  try {
    expect((await fetch(url + '/status', { method: 'POST' })).status).toBe(404)
    expect((await fetch(url + '/approvals/approve')).status).toBe(404)
    expect(await (await fetch(url + '/status')).json()).toEqual(unavailable)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
