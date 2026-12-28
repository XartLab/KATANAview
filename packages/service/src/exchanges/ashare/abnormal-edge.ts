// SPDX-License-Identifier: AGPL-3.0-only
// 异动边缘（cn.abnormalEdge）的真实源。个股日线读全市场盘后包存档（day-bars.ts），一只都不逐只请求；
// 上游请求只有基准指数日 K：交易所指定的 5 个，没有替代。

import { abnormalSteps, type AbnormalResult } from '@katanaview/market/cn-abnormal'
import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'
import { DEVIATION_BENCHMARKS } from '@katanaview/market/rules-cn'
import { CN_ABNORMAL_EDGE } from '@katanaview/market/wire/cn/cycle'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { Matrix } from './day-bars-calc.ts'
import { closeOf } from './pools.ts'

/** 够盖住整份日线存档（260 个交易日）再多几根。 */
export const ABNORMAL_INDEX_BARS = 300
/** 没取到、或回来的还缺最新一天：这么久以后再取。 */
const RETRY_MS = 60_000
/** 齐的指数留这么久（盘中当天那根还会变）。 */
const FRESH_MS = 3_600_000
/** 同一份存档最多记几个交易日的结果（翻往日用）。 */
const RESULTS_KEPT = 20

/** 最后一个收完盘的交易日（北京时间 15:00 收盘）。 */
export function lastFinishedDay(now: number): string {
  const { date, clock } = localClock(now, 'Asia/Shanghai')
  return clock >= '15:00' && isTradingDay(date, 'cn') ? date : previousTradingDay(date, 'cn')
}

export const abnormalEdgeSpec = (): DatasetSpec =>
  describeDataset(CN_ABNORMAL_EDGE, {
    refresh: { kind: 'once' },
    origin: { provider: 'tdx', official: false, note: 'Computed locally from TDX daily packages and index daily bars' },
  })

export function createAbnormalEdge(options: {
  matrixAt: (date: string | undefined) => Promise<{ matrix: Matrix; end: number }>
  /** 一个指数的日涨跌幅（小数）：日期 → 涨跌幅。取不到抛错。 */
  indexChanges: (ref: string) => Promise<ReadonlyMap<string, number>>
  now?: () => number
  log?: (message: string, error?: unknown) => void
}) {
  const now = options.now ?? Date.now
  type Index = { at: number; changes: ReadonlyMap<string, number> | null; version: number }
  const indexes = new Map<string, Index>()
  const pending = new Map<string, Promise<Index>>()
  let version = 0
  const results = new WeakMap<Matrix, Map<string, Promise<AbnormalResult>>>()

  /** 一个指数：齐的留一小时，取不到或缺存档最后那天的一分钟后再取。 */
  function indexOf(ref: string, latest: string): Promise<Index> {
    const have = indexes.get(ref)
    if (have && now() - have.at < (have.changes?.has(latest) ? FRESH_MS : RETRY_MS)) return Promise.resolve(have)
    let request = pending.get(ref)
    if (!request) {
      request = options
        .indexChanges(ref)
        .catch((error: unknown) => {
          options.log?.(`异动边缘：基准指数 ${ref} 的日线取不到`, error)
          return null
        })
        .then((changes) => {
          // 内容没变不换版本号，算过的结果接着用。
          const same =
            have?.changes &&
            changes &&
            changes.size === have.changes.size &&
            [...changes].every(([date, change]) => have.changes!.get(date) === change)
          const entry = { at: now(), changes, version: same ? have.version : ++version }
          indexes.set(ref, entry)
          pending.delete(ref)
          return entry
        })
      pending.set(ref, request)
    }
    return request
  }

  /** 分段算，每段让出一次；同一个交易日、同一批指数数据只算一次。 */
  function compute(matrix: Matrix, end: number, benchmarks: Map<string, ReadonlyMap<string, number>>, key: string) {
    let cached = results.get(matrix)
    if (!cached) results.set(matrix, (cached = new Map()))
    let result = cached.get(key)
    if (!result) {
      result = (async () => {
        const steps = abnormalSteps({
          calendar: matrix.calendar,
          stored: matrix.stored,
          end,
          series: matrix.series,
          benchmarks,
        })
        let step = steps.next()
        while (!step.done) {
          await new Promise((resolve) => setImmediate(resolve))
          step = steps.next()
        }
        return step.value
      })()
      cached.set(key, result)
      if (cached.size > RESULTS_KEPT) cached.delete(cached.keys().next().value!)
      result.catch(() => cached.delete(key))
    }
    return result
  }

  return {
    async query(date: string | undefined): Promise<DatasetTable> {
      const { matrix, end } = await options.matrixAt(date)
      const latest = matrix.calendar[matrix.stored.lastIndexOf(true)]!
      const got = await Promise.all(DEVIATION_BENCHMARKS.map(async (ref) => ({ ref, ...(await indexOf(ref, latest)) })))
      const benchmarks = new Map(got.flatMap((item) => (item.changes ? [[item.ref, item.changes] as const] : [])))
      const { rows, computed } = await compute(
        matrix,
        end,
        benchmarks,
        `${end}|${got.map((item) => item.version).join()}`,
      )
      // 指数一个都取不到、或一只都没得列：写原因，不回一张全是判不了的表。
      if (benchmarks.size === 0 || (computed === 0 && !rows.some((row) => row.reason === 'noBenchmark')))
        throw new WireError(
          'source_error',
          `到 ${matrix.calendar[end]} 一只票都算不出偏离值：基准指数日线取不到，或日线存档太短`,
          { code: 'not_ready', text: '日线或指数数据不够' },
        )
      // 这天以后已经走完过一个交易日：要算的那个收盘已经过去，不给。
      const past = matrix.calendar[end]! !== lastFinishedDay(now())
      return {
        dataset: CN_ABNORMAL_EDGE.id,
        asOf: closeOf(matrix.calendar[end]!),
        availableAt: now(),
        source: { provider: 'tdx', fallback: false },
        rows: past ? rows.map((row) => ({ ...row, nextMove: null, nextDate: null })) : rows,
      }
    },
  }
}
