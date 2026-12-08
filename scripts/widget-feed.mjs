import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const fmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const clip = (value, n) => Array.from(value.trim().replace(/\s+/g, ' ')).slice(0, n).join('')

export const unavailable = {
  overview: 'Feed unavailable',
  details: 'Check the private widget host',
  updated: 'Not refreshed',
}

const validCount = value => Number.isSafeInteger(value) && value >= 0

export function formatDuckOps(data, now = Date.now()) {
  const generated = Date.parse(data?.generatedAt)
  if (!validCount(data?.ducksToPackToday) || !Array.isArray(data.customBuilds) ||
      !Number.isFinite(generated) || generated > now + 60_000) return unavailable
  if (now - generated > 15 * 60_000) return { ...unavailable, overview: 'Duck Ops data is stale', updated: 'As of ' + fmt.format(generated) }
  const builds = data.customBuilds.filter(item => item && typeof item.name === 'string' && item.name.trim() && validCount(item.quantity))
  const post = data.postAgent
  const postStatus = [post?.draft, post?.published, post?.unknown].every(validCount)
    ? `${post.draft} draft / ${post.published} live${post.unknown ? ' / ?' : ''}`
    : 'status unavailable'
  return {
    overview: `Pack today: ${data.ducksToPackToday}\nPosts: ${postStatus}`,
    details: builds.length ? [
      `Custom builds: ${builds.length}`,
      ...builds.slice(0, 2).map(item => `${item.quantity}x ${clip(item.name, 20)}`),
      ...(builds.length > 2 ? [`+${builds.length - 2} more`] : []),
    ].join('\n') : 'No custom builds',
    updated: 'As of ' + fmt.format(generated),
  }
}

export function createWidgetFeed({ upstream = 'http://127.0.0.1:8780/widget-status.json', fetchImpl = fetch } = {}) {
  return createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/status') {
      res.writeHead(404)
      return res.end()
    }
    let snapshot = unavailable
    try {
      const upstreamResponse = await fetchImpl(upstream, { redirect: 'error', signal: AbortSignal.timeout(4000) })
      if (upstreamResponse.ok) snapshot = formatDuckOps(await upstreamResponse.json())
    } catch {
      // Return a visible offline state instead of leaving the last good content on the lens.
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(snapshot))
  })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  createWidgetFeed({ upstream: process.env.WIDGET_UPSTREAM_URL }).listen(8782, '127.0.0.1', () => {
    console.log('Widget feed listening on 127.0.0.1:8782/status')
  })
}
