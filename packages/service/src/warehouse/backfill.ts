// SPDX-License-Identifier: AGPL-3.0-only
import { msToNs, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire'
import { findGaps } from './gaps.ts'
import type { Interval, ListedSeries, Series, Warehouse } from './warehouse.ts'

// 回补任务框架（#1623 已定的第 6、8 条，决策记录 0045）：按缺口检测的结果，把仓库里没取过的交易日从数据源取回来写进去。
// 接入形状照 vectorbt PRO 的 RemoteData（vectorbt.pro/zh/features/data/market-data-sources，2026-11-06 读）：数据源只实现「取一个品种、一段时间」，
// 长时段切成多次请求、批量、出错跳过、写进仓库都在这里。批量里单个品种出错就跳过并记原因（vectorbt 的 skip_on_error），不中断整批，原因进报告。
// 增量更新（从已存的最后一根接着取、替换最后一根）是 Warehouse.update，不在这里：回补补的是中间的洞。

/** 一次回补最多取多少段（一段是 chunkOf 切出来的一个区间：日线 28 天，小时线 7 天，分钟、秒线 1 天，同历史块缓存的块长）。
 * 依据：一段最多 1 到 2 个请求（币安 1 分钟线一天 1440 根，单页上限 1500，一次取全），一轮最多 8 段 ≈ 16 个请求，一小时四轮 ≈ 64 个请求，
 * 约每分钟 1 个；币安 REST 的限额是按 IP 算的每分钟请求权重（现货 6000，K 线单次权重 1 到 10；数字读自记忆，待核对），
 * 这点量不到限额的 1%，而且请求都走连接器自己的限频器，和图表共用，回补排在后面排队，不会挤掉用户正在看的图。 */
export const MAX_CHUNKS_PER_RUN = 8

/**
 * 两轮之间隔多久：15 分钟。依据：缺口是「一个 UTC 日过完并等过 settle 之后」才出现的，一个序列一天最多新增一个缺口，
 * 15 分钟的延迟相对一天的粒度可以忽略；每轮先扫本地的帧索引（不碰网络，一个序列几十到几百次 96 字节的读），只有真有缺口才发请求，所以轮询本身几乎不花什么。
 * 间隔再短没有收益，再长（比如一天一轮）则用户刚打开软件时要等很久才补上昨天的。
 */
export const BACKFILL_INTERVAL_MS = 15 * 60_000

const DAY_MS = 86_400_000
const CHUNK_DAYS: Readonly<Record<OhlcvSchemaName, number>> = {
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
  maxChunks?: number
  signal?: AbortSignal
  log?: (message: string, error?: unknown) => void
}

export type BackfillReport = {
  filled: { series: Series; from: bigint; to: bigint; rows: number }[]
  /** 出错跳过的序列与原因（单个品种出错不中断整批）。 */
  skipped: { series: Series; reason: string }[]
  /** 预算用完时还没处理的段数。 */
  remaining: number
}

/** 把缺口切成块长的段。 */
function chunksOf(schema: OhlcvSchemaName, gap: Interval): Interval[] {
  const step = msToNs(CHUNK_DAYS[schema] * DAY_MS)
  const out: Interval[] = []
  for (let from = gap.from; from < gap.to; from += step)
    out.push({ from, to: from + step < gap.to ? from + step : gap.to })
  return out
}

export async function runBackfill(options: BackfillOptions): Promise<BackfillReport> {
  const { warehouse, log } = options
  const report: BackfillReport = { filled: [], skipped: [], remaining: 0 }
  let budget = options.maxChunks ?? MAX_CHUNKS_PER_RUN
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  for (const series of await warehouse.list()) {
    const source = options.sourceOf(series)
    if (!source) continue
    try {
      const gaps = await findGaps(warehouse, series, { now: options.now, settleMs: options.settleMs })
      const chunks = gaps.flatMap((gap) => chunksOf(series.schema, gap))
      for (const [index, chunk] of chunks.entries()) {
        if (budget <= 0) {
          report.remaining += chunks.length - index
          break
        }
        signal.throwIfAborted()
        budget--
        const records = await source.fetch(series, chunk.from, chunk.to, signal)
        await warehouse.put({ ...series, source: source.id, records, from: chunk.from, to: chunk.to })
        report.filled.push({ series, from: chunk.from, to: chunk.to, rows: records.length })
      }
    } catch (error) {
      if (signal.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      report.skipped.push({ series, reason })
      log?.(`回补跳过 ${series.schema} ${series.instrument}：${reason}`)
    }
  }
  return report
}

export type BackfillSchedule = { stop(): void }

/**
 * 定时回补：每 intervalMs 一轮，轮与轮不重叠（上一轮没跑完就等它）。第一轮在一个间隔之后，不拖启动。定时器 unref，不拦着进程退出。
 */
export function startBackfill(
  options: BackfillOptions & { intervalMs?: number; onReport?: (report: BackfillReport) => void },
): BackfillSchedule {
  const intervalMs = options.intervalMs ?? BACKFILL_INTERVAL_MS
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    timer = setTimeout(() => {
      runBackfill({ ...options, signal: controller.signal })
        .then((report) => options.onReport?.(report))
        .catch((error: unknown) => {
          if (!controller.signal.aborted) options.log?.('回补这一轮失败', error)
        })
        .finally(() => {
          if (!controller.signal.aborted) schedule()
        })
    }, intervalMs)
    timer.unref()
  }
  schedule()
  return {
    stop() {
      controller.abort()
      clearTimeout(timer)
    },
  }
}
