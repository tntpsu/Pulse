import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatDuckOps, unavailable } from '../scripts/widget-feed.mjs'
import { renderWidgetResponse } from '../widget-relay/src/validate'

const root = resolve(__dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'widget/manifest.json'), 'utf8'))
const layout = JSON.parse(readFileSync(resolve(root, 'widget/layout.json'), 'utf8'))

const RESPONSE_KEYS = [
  'title',
  'first',
  'second',
  'third',
  'fourth',
  'detailTitle',
  'detail1',
  'detail2',
  'detail3',
  'detail4',
  'detail5',
  'detail6',
  'detail7',
] as const

function assertPayloadMatchesManifest(payload: Record<string, unknown>) {
  for (const key of RESPONSE_KEYS) {
    expect(payload).toHaveProperty(key)
    expect(typeof payload[key]).toBe('string')
  }
  for (const [name, path] of Object.entries(manifest.data.responseMap as Record<string, string>)) {
    const jsonKey = path.replace(/^\$\./, '')
    expect(payload).toHaveProperty(jsonKey)
    expect(manifest.bindings[name]?.from).toBe(`data.${name}`)
  }
  for (const viewName of ['card', 'expanded'] as const) {
    const view = layout[viewName]
    for (const block of view.textObject) {
      if (!(block.containerName in manifest.bindings)) continue
      const from = manifest.bindings[block.containerName].from as string
      const dataKey = from.replace(/^data\./, '')
      const jsonKey = (manifest.data.responseMap[dataKey] as string).replace(/^\$\./, '')
      expect(typeof payload[jsonKey]).toBe('string')
    }
  }
}

describe('widget payload ↔ layout/manifest schema', () => {
  it('defaultData.response covers every responseMap + binding', () => {
    assertPayloadMatchesManifest(manifest.defaultData.response)
  })

  it('relay empty render matches the widget contract', () => {
    assertPayloadMatchesManifest(renderWidgetResponse(null))
  })

  it('relay published render matches the widget contract', () => {
    assertPayloadMatchesManifest(
      renderWidgetResponse({
        title: 'Duck Ops',
        card: { items: [{ text: 'Pack 4' }, { text: '2 drafts' }] },
        expanded: {
          items: [
            { text: 'Pack 4' },
            { text: '2 drafts' },
            { text: '1 custom' },
          ],
        },
      }),
    )
  })

  it('local widget-feed Duck Ops snapshot matches the widget contract', () => {
    const snapshot = formatDuckOps({
      generatedAt: new Date().toISOString(),
      ducksToPackToday: 4,
      postAgent: { draft: 1, published: 2, unknown: 0 },
      customBuilds: [{ name: 'Blue Jeep duck', quantity: 2 }],
    })
    assertPayloadMatchesManifest(snapshot)
  })

  it('unavailable feed snapshot matches the widget contract', () => {
    assertPayloadMatchesManifest(unavailable)
  })

  it('layout container counts stay within Even limits', () => {
    for (const viewName of ['card', 'expanded'] as const) {
      const view = layout[viewName]
      expect(view.containerTotalNum).toBe(view.textObject.length + view.imageObject.length)
      expect(view.textObject.length).toBeLessThanOrEqual(8)
      expect(view.imageObject.length).toBeLessThanOrEqual(4)
    }
  })
})
