// SPDX-License-Identifier: AGPL-3.0-only
import type { TraceSpan } from './trace-spans'

// 时间线的版面计算（#1068）。纯函数：时间域、刻度、扩轴、树拍平、时长写法。

/** 实时扩轴的倍数（规格 #1067：超出右边界按 1.25 倍扩）。 */
export const AXIS_GROWTH = 1.25
/** 实时时轴的起始长度（毫秒）；再短的一轮也先给这么宽，条不至于一出来就占满。 */
export const AXIS_FLOOR_MS = 2000

/** 详情里的输入输出原文超过这么多字就截断显示（复制仍复制全文）。 */
export const TRACE_TEXT_LIMIT = 2000

/** 一个 span 在 now 时刻的结束点：没结束的 running 跟着 now；没有时间的 null。 */
export function spanEnd(span: TraceSpan, now: number): number | null {
  if (span.startedAt === null) return null
  if (span.endedAt !== undefined) return span.endedAt
  return span.status === 'running' ? Math.max(span.startedAt, now) : span.startedAt
}

export type TraceDomain = { start: number; end: number }

/** 所有有时间的 span 占的区间；一个都没有是 null。还有 span 在跑时，右端至少到 now。 */
export function traceDomain(spans: readonly TraceSpan[], now: number): TraceDomain | null {
  let start = Infinity
  let end = -Infinity
  for (const span of spans) {
    const to = spanEnd(span, now)
    if (span.startedAt === null || to === null) continue
    start = Math.min(start, span.startedAt)
    end = Math.max(end, to)
  }
  return start === Infinity ? null : { start, end }
}

/** 实时时，时轴长度从 current（0 = 还没定）起按 AXIS_GROWTH 一档档放大，直到装得下 needed；够了就不变，不缩。 */
export function growAxis(current: number, needed: number): number {
  let axis = current > 0 ? current : AXIS_FLOOR_MS
  while (axis < needed) axis *= AXIS_GROWTH
  return axis
}

const NICE_STEPS_MS = [
  100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000,
]

/** 刻度：从 0 起每 step 一格，格数不超过 6；step 取好读的整数（0.5s、1s、2s、5s、10s、30s、1m…）。 */
export function axisTicks(axis: number): number[] {
  const step = NICE_STEPS_MS.find((candidate) => axis / candidate <= 6) ?? NICE_STEPS_MS.at(-1)!
  const ticks: number[] = []
  for (let at = 0; at <= axis + 1e-6; at += step) ticks.push(at)
  return ticks
}

/** 刻度上的字：0s、0.5s、10s、1m、1m30s。 */
export function tickLabel(ms: number): string {
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(1))}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return seconds === 0 ? `${minutes}m` : `${minutes}m${seconds}s`
}

/** 时长的写法：480ms、3.6s、42s、1m12s。 */
export function formatDuration(ms: number): string {
  const value = Math.max(0, ms)
  if (value < 1000) return `${Math.round(value)}ms`
  if (value < 10_000) return `${(value / 1000).toFixed(1)}s`
  if (value < 60_000) return `${Math.round(value / 1000)}s`
  const minutes = Math.floor(value / 60_000)
  return `${minutes}m${String(Math.round((value % 60_000) / 1000)).padStart(2, '0')}s`
}

export type TraceRowModel = {
  span: TraceSpan
  depth: number
  hasChildren: boolean
  /** 到它的父行隔几行（看得见的行里数）；没有父行是 0。画交接线用。 */
  fromParent: number
}

/** 按 parentId 排成树再拍平成要画的行；父不在列表里的当根。collapsed 里的 id 收起它的子级。 */
export function flattenSpans(spans: readonly TraceSpan[], collapsed: ReadonlySet<string>): TraceRowModel[] {
  const ids = new Set(spans.map((span) => span.id))
  const children = new Map<string, TraceSpan[]>()
  const roots: TraceSpan[] = []
  for (const span of spans) {
    if (span.parentId !== undefined && ids.has(span.parentId) && span.parentId !== span.id) {
      const list = children.get(span.parentId) ?? []
      list.push(span)
      children.set(span.parentId, list)
    } else roots.push(span)
  }
  const rows: TraceRowModel[] = []
  const seen = new Set<string>()
  const visit = (span: TraceSpan, depth: number, parentRow: number | null) => {
    if (seen.has(span.id)) return
    seen.add(span.id)
    const kids = children.get(span.id) ?? []
    const row = rows.length
    rows.push({ span, depth, hasChildren: kids.length > 0, fromParent: parentRow === null ? 0 : row - parentRow })
    if (!collapsed.has(span.id)) for (const kid of kids) visit(kid, depth + 1, row)
  }
  for (const root of roots) visit(root, 0, null)
  return rows
}

export type TraceSummary = { duration: number | null; models: number; tools: number; errors: number }

export function summarize(spans: readonly TraceSpan[], now: number): TraceSummary {
  const domain = traceDomain(spans, now)
  return {
    duration: domain ? domain.end - domain.start : null,
    models: spans.filter((span) => span.kind === 'model').length,
    tools: spans.filter((span) => span.kind === 'tool').length,
    errors: spans.filter((span) => span.status === 'failed').length,
  }
}

export type LabelSide = 'right' | 'inside' | 'left'

/** 读数一个字符大约占的宽度与左右留白（px，mono 10px）；时轴最窄时一条车道约 208px（行最小 360 减左列 144 与边距 8）。 */
const LABEL_CHAR_PX = 6.5
const LABEL_PAD_PX = 12
const MIN_LANE_PX = 208

/**
 * 条的时长读数画在哪（#1068）：右边放得下就在条右边；放不下就画在条里面（靠右）——翻到左边会被读成开始时间；
 * 条也短得放不下才翻到左边。startPct / stopPct 是条在时轴上的百分比位置，chars 是读数的字数。按最窄的车道估，宁可早翻。
 */
export function labelSide(startPct: number, stopPct: number, chars: number): LabelSide {
  const need = ((chars * LABEL_CHAR_PX + LABEL_PAD_PX) / MIN_LANE_PX) * 100
  if (100 - stopPct >= need) return 'right'
  if (stopPct - startPct >= need) return 'inside'
  return 'left'
}
