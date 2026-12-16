import { describe, expect, it } from 'vitest'
import {
  parseWidgetPayload,
  renderWidgetResponse,
  ValidateError,
} from '../src/validate'

describe('parseWidgetPayload', () => {
  it('accepts shared items (card capped at 4)', () => {
    const stored = parseWidgetPayload({
      title: 'Today',
      items: ['a', 'b', 'c', 'd'],
    })
    expect(stored.title).toBe('Today')
    expect(stored.card.items.map(i => i.text)).toEqual(['a', 'b', 'c', 'd'])
    expect(stored.expanded.items).toHaveLength(4)
  })

  it('rejects more than 4 card items', () => {
    expect(() => parseWidgetPayload({ items: ['1', '2', '3', '4', '5'] })).toThrow(
      ValidateError,
    )
  })

  it('rejects items over 512 UTF-8 bytes', () => {
    const big = 'x'.repeat(513)
    expect(() => parseWidgetPayload({ items: [big] })).toThrow(ValidateError)
  })

  it('accepts separate card + expanded views', () => {
    const stored = parseWidgetPayload({
      title: 'Pack',
      card: { items: ['4 to pack'] },
      expanded: { items: ['4 to pack', '2 custom', '1 reply'] },
    })
    expect(stored.card.items).toHaveLength(1)
    expect(stored.expanded.items).toHaveLength(3)
  })

  it('rejects unknown fields', () => {
    expect(() => parseWidgetPayload({ items: [], extra: true })).toThrow(ValidateError)
  })
})

describe('renderWidgetResponse', () => {
  it('maps stored items onto Even responseMap keys', () => {
    const rendered = renderWidgetResponse({
      title: 'Pack',
      card: { items: [{ text: 'one' }, { text: 'two' }] },
      expanded: {
        items: [
          { text: 'one' },
          { text: 'two' },
          { text: 'three' },
        ],
      },
    })
    expect(rendered.title).toBe('Pack')
    expect(rendered.first).toBe('one')
    expect(rendered.second).toBe('two')
    expect(rendered.third).toBe('')
    expect(rendered.detail3).toBe('three')
    expect(rendered.detail7).toBe('')
  })

  it('returns empty defaults when nothing published', () => {
    expect(renderWidgetResponse(null).title).toBe('Pulse')
    expect(renderWidgetResponse(null).updated).toBe('No data yet')
  })
})
