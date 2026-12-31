import type { Trade, TradeCoverage } from '@katanaview/chart'
import { archivedTrades } from '../../../connections/sources/trade-prices'
import type { DataSource } from '../../../connections/sources/source-types'
import { intervalSnapshot, readIntervalPage, type WindowSpec } from './interval-cost'

export type Snapshot = ReturnType<typeof intervalSnapshot>
export type IntervalResponse = {
  snapshot: Snapshot | null
  archived?: boolean
  error?: 'unsupported' | 'failed' | 'offline' | 'duration'
}

// 存档接口一次只接收七天。分段只搬运逐笔，整单统一去重、应用限价历史、核查覆盖和计算基准。
const span = 7 * 86_400_000
export async function queryInterval(
  source: Pick<DataSource, 'feed'> | null,
  spec: WindowSpec,
  signal: AbortSignal,
  origin: 'auto' | 'archive' | 'feed' = 'auto',
): Promise<IntervalResponse> {
  if (!Number.isSafeInteger(spec.start) || !Number.isSafeInteger(spec.end) || spec.start < 0 || spec.end < spec.start)
    return { snapshot: null, error: 'duration' }
  const prints: Trade[] = []
  let coverage: TradeCoverage | null = null
  let feed: ReturnType<DataSource['feed']> | undefined
  let width = span
  for (let start = spec.start; start <= spec.end;) {
    signal.throwIfAborted()
    const end = Math.min(start + width, spec.end)
    const part = { ...spec, start, end }
    const archive = origin === 'feed' ? null : await archivedTrades(part, signal)
    signal.throwIfAborted()
    if (!archive) {
      // 存档中间缺段时，整单改用同一行情源重读。禁止把两个来源拼成完整覆盖。
      if (start !== spec.start && !feed && origin === 'auto' && source)
        return queryInterval(source, spec, signal, 'feed')
      if (!source || origin === 'archive') return { snapshot: null, error: 'offline' }
      feed ??= source.feed()
      if (!feed.getTrades) return { snapshot: null, error: 'unsupported' }
      origin = 'feed'
    }
    const page = archive === 'limit' ? null : (archive ?? (await readIntervalPage(feed!, part, signal)))
    signal.throwIfAborted()
    // 存档 413 或行情页数用尽，只缩小当前闭区间。单毫秒仍无法取全时没有可靠游标，不能跳过。
    if (!page) {
      if (end === start) return { snapshot: null }
      width = Math.floor((end - start) / 2)
      continue
    }
    for (const trade of page.trades) if (trade.time >= start && trade.time <= end) prints.push(trade)
    if (start === spec.start) coverage = page.coverage
    else if (!coverage || !page.coverage) coverage = null
    else {
      const next = page.coverage
      const contiguous = next.from <= start && next.rest === 'complete' && !next.lost && !next.gaps.length
      const gaps: TradeCoverage['gaps'] = [...coverage.gaps]
      if (coverage.lost && !gaps.length) gaps.push({ ...coverage.lost, lost: true })
      if (next.gaps.length) gaps.push(...next.gaps)
      else if (next.lost) gaps.push({ ...next.lost, lost: true })
      else if (!contiguous)
        gaps.push({
          from: start,
          to: next.from > start ? Math.min(end, next.from - 1) : end,
          lost: next.rest === 'end' || next.rest === 'lost',
        })
      coverage = contiguous ? coverage : { ...next, from: next.from > start ? next.from : end + 1, gaps }
    }
    width = Math.min(span, width * 2 + 1)
    start = end + 1
  }
  const snapshot = intervalSnapshot(spec, prints, coverage)
  return feed ? { snapshot } : { snapshot, archived: true }
}
