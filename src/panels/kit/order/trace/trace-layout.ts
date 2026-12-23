// SPDX-License-Identifier: AGPL-3.0-only
import type { TraceSpan } from './trace-spans'

// 时间线的版面计算（#1068）。纯函数：时间域、扩轴、时长写法。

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

/** 时长的写法：480ms、3.6s、42s、1m12s。 */
export function formatDuration(ms: number): string {
  const value = Math.max(0, ms)
  if (value < 1000) return `${Math.round(value)}ms`
  if (value < 10_000) return `${(value / 1000).toFixed(1)}s`
  if (value < 60_000) return `${Math.round(value / 1000)}s`
  const minutes = Math.floor(value / 60_000)
  return `${minutes}m${String(Math.round((value % 60_000) / 1000)).padStart(2, '0')}s`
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
