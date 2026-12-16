import {
  MAX_CARD_ITEMS,
  MAX_EXPANDED_ITEMS,
  MAX_ITEM_BYTES,
  MAX_PNG_BASE64_CHARS,
  MAX_PNG_EDGE_PX,
  MAX_TITLE_BYTES,
} from './limits'

const encoder = new TextEncoder()

export class ValidateError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertFields(value: Record<string, unknown>, allowed: string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new ValidateError('invalid_fields')
  }
}

function utf8Bytes(text: string): number {
  return encoder.encode(text).byteLength
}

export function normalizeText(value: unknown, maxBytes: number, multiline = false): string {
  if (typeof value !== 'string') throw new ValidateError('invalid_text')
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (!text || utf8Bytes(text) > maxBytes) throw new ValidateError('invalid_text')
  const check = multiline ? text.replaceAll('\n', '') : text
  if (/\p{Cc}/u.test(check)) throw new ValidateError('invalid_text')
  return text
}

function pngBase64(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_PNG_BASE64_CHARS + 30) {
    throw new ValidateError('invalid_thumbnail')
  }
  const base64 = value.replace(/^data:image\/png;base64,/, '')
  if (
    base64.length > MAX_PNG_BASE64_CHARS ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) ||
    base64.length % 4 !== 0
  ) {
    throw new ValidateError('invalid_thumbnail')
  }
  const binary = atob(base64)
  const dim = (offset: number) =>
    binary.charCodeAt(offset) * 16_777_216 +
    binary.charCodeAt(offset + 1) * 65536 +
    binary.charCodeAt(offset + 2) * 256 +
    binary.charCodeAt(offset + 3)
  if (
    binary.length < 45 ||
    !binary.startsWith('\x89PNG\r\n\x1a\n') ||
    !binary.includes('IHDR') ||
    dim(16) < 1 ||
    dim(16) > MAX_PNG_EDGE_PX ||
    dim(20) < 1 ||
    dim(20) > MAX_PNG_EDGE_PX
  ) {
    throw new ValidateError('invalid_thumbnail')
  }
  return base64
}

export interface WidgetItem {
  text: string
  image?: string
}

export interface WidgetView {
  title?: string
  items: WidgetItem[]
}

export interface StoredWidget {
  title: string
  card: WidgetView
  expanded: WidgetView
}

function parseItems(items: unknown, maxItems: number): WidgetItem[] {
  if (!Array.isArray(items) || items.length > maxItems) throw new ValidateError('invalid_items')
  return items.map((item, index) => {
    if (typeof item === 'string') {
      return { text: normalizeText(item, MAX_ITEM_BYTES, true) }
    }
    if (!isObject(item)) throw new ValidateError('invalid_items')
    assertFields(item, ['text', 'image'])
    const text = normalizeText(item.text, MAX_ITEM_BYTES, true)
    if (item.image === undefined) return { text }
    if (index >= MAX_CARD_ITEMS) throw new ValidateError('invalid_thumbnail_slot')
    return { text, image: pngBase64(item.image) }
  })
}

function parseView(value: unknown, maxItems: number): WidgetView {
  if (!isObject(value)) throw new ValidateError('invalid_fields')
  assertFields(value, ['title', 'items', 'layout'])
  if (value.layout !== undefined && value.layout !== 'text' && value.layout !== 'thumbnails') {
    throw new ValidateError('invalid_layout')
  }
  const view: WidgetView = { items: parseItems(value.items ?? [], maxItems) }
  if (value.title !== undefined) view.title = normalizeText(value.title, MAX_TITLE_BYTES)
  return view
}

/** Accept Widget Bridge–shaped widget bodies and normalize for storage. */
export function parseWidgetPayload(value: unknown): StoredWidget {
  if (!isObject(value)) throw new ValidateError('invalid_fields')
  assertFields(value, ['title', 'layout', 'items', 'card', 'expanded'])
  const title =
    value.title === undefined ? 'Pulse' : normalizeText(value.title, MAX_TITLE_BYTES)

  if (value.card === undefined && value.expanded === undefined) {
    const items = parseItems(value.items ?? [], MAX_CARD_ITEMS)
    const expandedItems = parseItems(value.items ?? [], MAX_EXPANDED_ITEMS)
    return {
      title,
      card: { items },
      expanded: { items: expandedItems },
    }
  }
  if (value.items !== undefined || value.layout !== undefined) {
    throw new ValidateError('invalid_fields')
  }
  const card = parseView(value.card, MAX_CARD_ITEMS)
  const expanded = parseView(value.expanded, MAX_EXPANDED_ITEMS)
  return { title, card, expanded }
}

/** Flatten stored widget into Even responseMap fields for Pulse's layout. */
export function renderWidgetResponse(stored: StoredWidget | null): Record<string, string> {
  const empty = {
    title: 'Pulse',
    first: '',
    second: '',
    third: '',
    fourth: '',
    detailTitle: 'Pulse',
    detail1: '',
    detail2: '',
    detail3: '',
    detail4: '',
    detail5: '',
    detail6: '',
    detail7: '',
    updated: 'No data yet',
  }
  if (!stored) return empty
  const cardTitle = stored.card.title ?? stored.title
  const detailTitle = stored.expanded.title ?? stored.title
  const card = stored.card.items.map(i => i.text)
  const expanded = stored.expanded.items.map(i => i.text)
  return {
    title: cardTitle,
    first: card[0] ?? '',
    second: card[1] ?? '',
    third: card[2] ?? '',
    fourth: card[3] ?? '',
    detailTitle,
    detail1: expanded[0] ?? '',
    detail2: expanded[1] ?? '',
    detail3: expanded[2] ?? '',
    detail4: expanded[3] ?? '',
    detail5: expanded[4] ?? '',
    detail6: expanded[5] ?? '',
    detail7: expanded[6] ?? '',
    updated: 'Live',
  }
}
