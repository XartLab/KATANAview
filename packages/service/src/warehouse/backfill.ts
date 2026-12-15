// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay } from '@katanaview/market/rules'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { settledAt } from '../exchanges/ashare/archive.ts'
import { runInBackground } from '../priority.ts'
import { classifyEmpty, type EmptyAnswer } from './calendar.ts'
import { findGaps } from './gaps.ts'
import type { Interval, ListedSeries, Series, Warehouse } from './warehouse.ts'

// 回补任务框架（#1623 已定的第 6、8 条，决策记录 0045）：按缺口检测的结果，把仓库里没取过的交易日从数据源取回来写进去。
// 接入形状照 vectorbt PRO 的 RemoteData（vectorbt.pro/zh/features/data/market-data-sources，2026-11-06 读）：数据源只实现「取一个品种、一段时间」，
// 长时段切成多次请求、批量、出错跳过、写进仓库都在这里。批量里单个品种出错就跳过并记原因（vectorbt 的 skip_on_error），不中断整批，原因进报告。
// 增量更新（从已存的最后一根接着取、替换最后一根）是 Warehouse.update，不在这里：回补补的是中间的洞。
//
// 什么时候补：事件驱动，不轮询，也就没有「间隔」「每轮几段」这类没有依据的数（主会话在 #1624 审查里定）：
// - 服务启动；
// - 数据源断线重连之后（断开期间的那段是缺口）；
// - A 股每个交易日北京时间 15:05 之后（与每日存档「算定」的时刻同一个，archive.ts 的 settledAt）。
// 怎么补：整个回补跑在 runInBackground 里，请求走各数据源自己的限频请求口（币安、OKX 的权重限频器，A 股每家上游的串行队列），
// 排在所有前台请求（实时行情、用户正在看的图）后面，所以不用再限制每轮取多少。

const DAY_MS = 86_400_000
/** 每次向来源要几天（回补、重新取、数据集操作共用）。 */
export const CHUNK_DAYS: Readonly<Record<OhlcvSchemaName, number>> = {
  'ohlcv-1s': 1,
  'ohlcv-1m': 1,
  'ohlcv-1h': 7,
  'ohlcv-1d': 28,
}

export type BackfillSource = {
  /** 数据来源编号（写进索引帧）。 */
  id: string
  /** 取 [from, to) 的记录（升序）；取不到就抛，不回空数组冒充（决策记录 0005）。 */
  fetch(series: Series, from: bigint, to: bigint, signal: AbortSignal): Promise<readonly RecordOf<OhlcvSchemaName>[]>
}

export type BackfillOptions = {
  warehouse: Warehouse
  /** 这个序列该问谁；undefined 是没有来源（本轮跳过，不算错）。 */
  sourceOf(series: ListedSeries): BackfillSource | undefined
  now: () => number
  settleMs?: number
  signal?: AbortSignal
  log?: (message: string, error?: unknown) => void
  /** 只补这个来源（索引帧里记的 source）的序列；不给就是全部。 */
  only?: string
}

export type BackfillReport = {
  filled: { series: Series; from: bigint; to: bigint; rows: number }[]
  /** 数据源回了 0 行的段：reason 是 confirmed-no-data（交易日历上本来没有交易，已记成覆盖）或 source-returned-empty（日历说该有，没记覆盖，下次再试）。 */
  empty: { series: Series; from: bigint; to: bigint; reason: EmptyAnswer }[]
  /** 出错跳过的序列与原因（单个品种出错不中断整批）。 */
  skipped: { series: Series; reason: string }[]
}

/** 把缺口切成块长的段（一段最多一两个请求）。 */
function chunksOf(schema: OhlcvSchemaName, gap: Interval): Interval[] {
  const step = msToNs(CHUNK_DAYS[schema] * DAY_MS)
  const out: Interval[] = []
  for (let from = gap.from; from < gap.to; from += step)
    out.push({ from, to: from + step < gap.to ? from + step : gap.to })
  return out
}

export type SegmentResult =
  | { kind: 'filled'; rows: number }
  /** 源回了 0 行：confirmed-no-data 已记成覆盖；source-returned-empty 没记覆盖（缺口仍在）。 */
  | { kind: 'empty'; reason: EmptyAnswer }

/**
 * 取一段 [from, to) 写进仓库并记取数结果（回补与界面上的「重新取」共用这一份，#2377）：取数在后台优先级里发，
 * 回 0 行时按交易日历分类（calendar.ts 的 classifyEmpty）；取不到就抛，调用方决定记不记失败。
 */
export async function fillSegment(
  warehouse: Warehouse,
  source: BackfillSource,
  series: Series,
  segment: Interval,
  signal: AbortSignal,
  log?: BackfillOptions['log'],
  /**
   * 清除代次（#2860）：一次要取好几段的调用方（回补、补日 K、重新取、数据集操作）在开始时读一次传进来，
   * 中途这个序列被清除了，后面每一段都不写回去；不给就是取这一段之前读。
   */
  generation = warehouse.generation(series),
): Promise<SegmentResult> {
  const records = await runInBackground(() => source.fetch(series, segment.from, segment.to, signal))
  if (records.length === 0) {
    const reason = classifyEmpty(series.instrument, segment.from, segment.to)
    log?.(`回补 ${series.schema} ${series.instrument}：源回了 0 行（${reason}）`)
    if (reason === 'source-returned-empty') {
      await warehouse.recordFetch(
        series,
        { source: source.id, result: reason, from: segment.from, to: segment.to },
        generation,
      )
      return { kind: 'empty', reason }
    }
    await warehouse.put({ ...series, source: source.id, records, from: segment.from, to: segment.to, generation })
    await warehouse.recordFetch(
      series,
      { source: source.id, result: 'confirmed-no-data', from: segment.from, to: segment.to },
      generation,
    )
    return { kind: 'empty', reason }
  }
  await warehouse.put({ ...series, source: source.id, records, from: segment.from, to: segment.to, generation })
  await warehouse.recordFetch(
    series,
    { source: source.id, result: 'rows', from: segment.from, to: segment.to, rows: records.length },
    generation,
  )
  return { kind: 'filled', rows: records.length }
}

/** 跑一遍：列出所有序列，找缺口，一段一段取回来写进去。取数在后台优先级里发。 */
export async function runBackfill(options: BackfillOptions): Promise<BackfillReport> {
  const { warehouse, log } = options
  const report: BackfillReport = { filled: [], empty: [], skipped: [] }
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  for (const series of await warehouse.list()) {
    if (options.only !== undefined && series.source !== options.only) continue
    const source = options.sourceOf(series)
    if (!source) continue
    // 正在取的这一段：出错时把原因记在它名下（出错发生在 findGaps 里就没有这一段，不记）
    let current: Interval | undefined
    const generation = warehouse.generation(series)
    try {
      const gaps = await findGaps(warehouse, series, { now: options.now, settleMs: options.settleMs })
      for (const chunk of gaps.flatMap((gap) => chunksOf(series.schema, gap))) {
        signal.throwIfAborted()
        current = chunk
        const result = await fillSegment(warehouse, source, series, chunk, signal, log, generation)
        if (result.kind === 'empty')
          report.empty.push({ series, from: chunk.from, to: chunk.to, reason: result.reason })
        if (result.kind === 'filled' || result.reason === 'confirmed-no-data')
          report.filled.push({
            series,
            from: chunk.from,
            to: chunk.to,
            rows: result.kind === 'filled' ? result.rows : 0,
          })
      }
    } catch (error) {
      if (signal.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      if (current)
        await warehouse.recordFetch(series, { source: source.id, result: 'failed', ...current, reason }, generation)
      report.skipped.push({ series, reason })
      log?.(`回补跳过 ${series.schema} ${series.instrument}：${reason}`)
    }
  }
  return report
}

export type RefetchResult = {
  /** 写进仓库的段数与行数。 */
  filled: { segments: number; rows: number }
  /** 源回了 0 行的段数：confirmed 已记成覆盖，returnedEmpty 没记（缺口仍在）。 */
  empty: { confirmed: number; returnedEmpty: number }
  /** 取不到的原因（第一个出错的段停下，原因已记进取数记录）；没出错是 undefined。 */
  failed?: string
}

/**
 * 界面上的「重新取」（#2377）：把一段缺口按它原来的来源取一遍写进仓库，结果写进取数记录。
 * 一段一段（块长同回补）取，第一个出错的段记「请求失败」并停下，不往后试；不改已有的值，不做版本（决策记录 0046 的边界不变）。
 */
export async function refetchRange(
  warehouse: Warehouse,
  source: BackfillSource,
  series: Series,
  range: Interval,
  signal: AbortSignal,
  log?: BackfillOptions['log'],
): Promise<RefetchResult> {
  const result: RefetchResult = { filled: { segments: 0, rows: 0 }, empty: { confirmed: 0, returnedEmpty: 0 } }
  const generation = warehouse.generation(series)
  for (const chunk of chunksOf(series.schema, range)) {
    signal.throwIfAborted()
    try {
      const done = await fillSegment(warehouse, source, series, chunk, signal, log, generation)
      if (done.kind === 'filled') {
        result.filled.segments++
        result.filled.rows += done.rows
      } else if (done.reason === 'confirmed-no-data') result.empty.confirmed++
      else result.empty.returnedEmpty++
    } catch (error) {
      if (signal.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      await warehouse.recordFetch(series, { source: source.id, result: 'failed', ...chunk, reason }, generation)
      return { ...result, failed: reason }
    }
  }
  return result
}

export type Backfill = {
  /** 请求一次回补（reason 是日志里的原因：startup、reconnected、ashare-settled）。正在跑就记下，跑完再来一遍（来源合并）；不会同时跑两遍。 */
  trigger(reason: string, source?: string): void
  /** 当前排队与在跑的回补都跑完（测试用）。 */
  idle(): Promise<void>
  stop(): void
}

/** 事件驱动的回补：触发一次跑一遍，跑的时候又来触发就合并成再跑一遍。 */
export function createBackfill(options: BackfillOptions & { onReport?: (report: BackfillReport) => void }): Backfill {
  const controller = new AbortController()
  let running: Promise<void> | undefined
  // 排队的来源：null 是全部
  let pending: Set<string | null> | undefined
  const runPending = async () => {
    while (pending && !controller.signal.aborted) {
      const wanted = pending
      pending = undefined
      for (const only of wanted.has(null) ? [null] : wanted) {
        try {
          const report = await runBackfill({
            ...options,
            signal: controller.signal,
            ...(only === null ? { only: undefined } : { only }),
          })
          if (report.filled.length || report.empty.length || report.skipped.length) options.onReport?.(report)
        } catch (error) {
          if (!controller.signal.aborted) options.log?.('回补这一遍失败', error)
        }
      }
    }
  }
  return {
    trigger(reason, source) {
      if (controller.signal.aborted) return
      options.log?.(`回补：${reason}${source ? `（${source}）` : ''}`)
      ;(pending ??= new Set()).add(source ?? null)
      running ??= runPending().finally(() => {
        running = undefined
      })
    },
    async idle() {
      while (running) await running
    },
    stop() {
      controller.abort()
    },
  }
}

const BEIJING_MS = 8 * 3_600_000

/** 下一个 A 股交易日北京时间 15:05（毫秒 epoch，严格晚于 nowMs）。 */
export function nextAshareSettle(nowMs: number): number {
  const day = Math.floor((nowMs + BEIJING_MS) / DAY_MS) * DAY_MS - BEIJING_MS // 今天北京时间零点
  for (let i = 0; i < 40; i++) {
    const midnight = day + i * DAY_MS
    const date = new Date(midnight + BEIJING_MS).toISOString().slice(0, 10)
    if (isTradingDay(date, 'cn') && settledAt(date) > nowMs) return settledAt(date)
  }
  throw new Error('no trading day in the next 40 days')
}

/** setTimeout 的上限约 24.8 天（2^31 − 1 毫秒），再久的等待分段睡。 */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * A 股每个交易日 15:05（北京时间）之后触发一次这个来源的回补，然后排下一个交易日。定时器 unref，不拦着进程退出。
 * source 是 A 股在索引帧里记的来源编号。
 */
export function scheduleAshareSettle(backfill: Backfill, source: string, now: () => number): { stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const arm = () => {
    const at = nextAshareSettle(now())
    const wait = Math.min(at - now(), MAX_TIMER_MS)
    timer = setTimeout(
      () => {
        if (stopped) return
        if (now() >= at) {
          backfill.trigger('ashare-settled', source)
        }
        arm()
      },
      Math.max(wait, 1),
    )
    timer.unref()
  }
  arm()
  return {
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
