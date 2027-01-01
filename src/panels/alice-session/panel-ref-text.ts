// SPDX-License-Identifier: AGPL-3.0-only
import { catalogItem } from '../catalog'

export type PanelRef = {
  workspaceId: string
  widgetId: string
  kind: string
  symbol?: string
  timeframe?: string
  snapshot?: string
}
type RefSegment = { kind: 'text'; text: string } | { kind: 'ref'; raw: string; ref: PanelRef }
const fields = new Set(['workspaceId', 'widgetId', 'kind', 'symbol', 'timeframe', 'snapshot'])
function parsePanelRef(raw: string): PanelRef | null {
  try {
    const ref = JSON.parse(raw.slice(1)) as PanelRef
    if (
      !ref.workspaceId ||
      !ref.widgetId ||
      !ref.kind ||
      !Object.entries(ref).every(([key, value]) => fields.has(key) && typeof value === 'string')
    )
      return null
    return ref
  } catch {
    return null
  }
}
export function panelRefLabel(ref: PanelRef): string {
  if (ref.snapshot) {
    // 用选中时的标题区分同一图上的几根 K 线，不再查当前图表的品种或时区。
    const [heading, detail] = ref.snapshot.split('\n', 1)[0].split(' · ', 2)
    const start = detail?.match(/^\d{4}-(\d\d-\d\d(?: \d\d:\d\d(?::\d\d)?)?)/)?.[1]
    const label = heading.replace(/^\[[^\]]+\] /, '')
    if (ref.kind === 'chart' && start && label) return `${label} · ${start}`
    if (ref.kind === 'logs') {
      const id = heading.match(/^\[([^\]]+)\]/)?.[1]
      if (id) return id
    }
    if (label.trim()) return label
  }
  return [catalogItem(ref.kind)?.name ?? ref.kind, ref.symbol, ref.timeframe].filter(Boolean).join(' · ')
}
// 只匹配引用协议的扁平对象。花括号可能出现在转义的字符串里，不能简单找下一个右括号。
export function splitPanelRefs(text: string): RefSegment[] {
  const out: RefSegment[] = []
  let from = 0
  for (const match of text.matchAll(/@\{(?:[^{}"\r\n]|"(?:[^"\\\r\n]|\\.)*")*\}/g)) {
    const raw = match[0],
      ref = parsePanelRef(raw)
    if (!ref) continue
    if (match.index > from) out.push({ kind: 'text', text: text.slice(from, match.index) })
    out.push({ kind: 'ref', raw, ref })
    from = match.index + raw.length
  }
  if (from < text.length) out.push({ kind: 'text', text: text.slice(from) })
  return out
}
