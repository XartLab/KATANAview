// SPDX-License-Identifier: AGPL-3.0-only
// 盘中异动聚合 cn.intradaySignals（#2689，对齐表 TSP A03）：此刻的全市场快照（datasets.ts 的缓存，盘中 60 秒一张）逐只判七种信号，
// 判法在市场包的纯函数 cn-intraday-signals.ts（模拟源跑同一份）。这里只备输入：
// - 快照：cn.snapshot 的行（带今开、最高、最低、昨收）。
// - 60 日新高新低要的前 59 个交易日收盘：全市场日线存档（day-bars.ts 摆成的矩阵）。只用今天以前的（PIT）：终点是存档里「今天的上一个交易日」，
//   存档缺了那天就不判（不拿更早的收盘冒充）；价格按交易所昨收逐日调到终点口径（day-bars-calc.ts 的 adjustment），再乘「今天的昨收 ÷ 终点收盘」
//   调到今天的口径（今天除权除息也对得上）。存档没回补好的时候新高新低整张表都不判，source.incomplete 写为什么。
// 名字、列名的英文源文见 wire/cn/signals.ts；取不到的原因照这个连接器别处的写法用中文。

import {
  cnIntradaySignals,
  CN_HIGH_LOW_DAYS,
  signalQuoteOf,
  signalTableRows,
} from '@katanaview/market/cn-intraday-signals'
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_INTRADAY_SIGNALS } from '@katanaview/market/wire/cn/signals'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { adjustment, type Matrix, type Series } from './day-bars-calc.ts'
import { beijingDate } from './periods.ts'

const ORIGIN = {
  provider: 'tencent',
  official: false,
  note: 'Tencent quote snapshot with the TDX end-of-day archive (public web data, not an official API)',
}

export const intradaySignalsSpec = (): DatasetSpec =>
  describeDataset(CN_INTRADAY_SIGNALS, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN })

const BACK = CN_HIGH_LOW_DAYS - 1

/** 一只票前 59 个交易日调到终点口径的收盘（从早到晚）；end 往回不满 59 天、或中间断了是 null。 */
export function priorCloses(series: Series, end: number): number[] | null {
  if (end - BACK + 1 < 0) return null
  const factor = adjustment(series, end, BACK)
  const out: number[] = []
  for (let k = BACK - 1; k >= 0; k--) {
    if (Number.isNaN(factor[k]!)) return null
    out.push(series.close[end - k]! * factor[k]!)
  }
  return out
}

export type IntradaySignalsOptions = {
  /** 此刻的全市场快照（cn.snapshot，带今开、最高、最低、昨收）。 */
  snapshot: () => Promise<DatasetTable>
  /** 全市场日线存档的矩阵；还没有（没回补好、没开存档）就抛，新高新低不判。 */
  matrix: () => Promise<Matrix>
}

export function createIntradaySignals(options: IntradaySignalsOptions) {
  const byRef = new WeakMap<Matrix, Map<string, Series>>()
  const seriesOf = (matrix: Matrix) => {
    let map = byRef.get(matrix)
    if (!map) {
      map = new Map(matrix.series.map((series) => [series.ref, series]))
      byRef.set(matrix, map)
    }
    return map
  }

  return {
    async query(): Promise<DatasetTable> {
      const snapshot = await options.snapshot()
      const today = beijingDate(snapshot.asOf)
      let incomplete: string | undefined
      let closesOf: (symbol: string, prevClose: number | null) => number[] | null = () => null
      try {
        const matrix = await options.matrix()
        const end = matrix.calendar.indexOf(previousTradingDay(today, 'cn'))
        if (end < 0 || !matrix.stored[end])
          incomplete = new Error(`日线存档里没有 ${today} 的上一个交易日，这次没判 60 日新高新低`).message
        else {
          const series = seriesOf(matrix)
          closesOf = (symbol, prevClose) => {
            const one = series.get(symbol)
            const closes = one ? priorCloses(one, end) : null
            const base = one?.close[end]
            if (!closes || prevClose === null || !base || !Number.isFinite(base)) return null
            return closes.map((close) => (close * prevClose) / base)
          }
        }
      } catch (error) {
        incomplete = new Error(
          `全市场日线存档还不能用（${error instanceof Error ? error.message : String(error)}），这次没判 60 日新高新低`,
        ).message
      }
      const quotes = snapshot.rows.flatMap((row) => signalQuoteOf(row) ?? [])
      const prev = new Map(quotes.map((quote) => [quote.symbol, quote.prevClose]))
      const { rows } = cnIntradaySignals(quotes, (symbol) => closesOf(symbol, prev.get(symbol) ?? null), snapshot.asOf)
      return {
        dataset: CN_INTRADAY_SIGNALS.id,
        asOf: snapshot.asOf,
        availableAt: snapshot.availableAt,
        source: { ...snapshot.source, ...(incomplete ? { incomplete } : {}) },
        rows: signalTableRows(rows, new Map(snapshot.rows.map((row) => [String(row.symbol), row]))),
      }
    },
  }
}
