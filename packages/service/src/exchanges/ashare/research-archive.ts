// SPDX-License-Identifier: AGPL-3.0-only
// 全市场日线存档给研究工作流（脚本扫描）的读口（#2170）：存档的矩阵（day-bars-calc.ts）按「那天有行情的股票」「一只票到某天的最近 N 个交易日」两种问法读。
// 口径：不复权价（存档就是不复权的）、昨收是交易所口径、成交量是股（通达信盘后包，day-bars.ts）；窗口里没存档的日子与这只票没行情的日子不在返回里，
// 只记缺了几天（gaps），不插值、不拿别的日子顶。数据源的 K 线（腾讯日线）的量是手还是股由上游定、没核对，所以同一份脚本在存档与在 K 线上的成交量读数单位可能不同（待核对）。

import type { ArchiveFailure, DailyArchive, ScanBar, ScanMember } from '../../research/market-data.ts'
import { endIndex } from './day-bars-calc.ts'
import { perVersion, type Matrix, type Series } from './day-matrix.ts'

const valid = (value: number) => Number.isFinite(value) && value > 0

/** 目标日这一根能不能用：开高低收都得是正数（有值、不是 0）。 */
function barUsable(series: Series, at: number): boolean {
  return valid(series.open[at]) && valid(series.high[at]) && valid(series.low[at]) && valid(series.close[at])
}

export function createDailyArchive(loadMatrix: () => Promise<Matrix>): DailyArchive {
  const refs = perVersion((matrix) => new Map(matrix.series.map((series) => [series.ref, series])))
  async function load(): Promise<Matrix | ArchiveFailure> {
    try {
      return await loadMatrix()
    } catch (error) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给人看的原因，随响应交给页面，不进界面的翻译
      return { ok: false, error: 'empty', message: error instanceof Error ? error.message : '全市场日线存档还不能读' }
    }
  }
  /** asOf 那天的下标；没有就是原因。跟取数在同一段同步代码里调（day-matrix.ts）。 */
  function endOf(matrix: Matrix, asOf: string | null): number | ArchiveFailure {
    return (
      endIndex(matrix, asOf ?? undefined) ?? {
        ok: false,
        error: asOf === null ? 'empty' : 'no_day',
        message:
          asOf === null
            ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
              '全市场日线存档里一天都没有'
            : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
              `${asOf} 这一天没有全市场日线存档（只存最近 260 个交易日，没存到的日子补不回来）`,
      }
    )
  }
  return {
    async universe(asOf) {
      const matrix = await load()
      if ('ok' in matrix) return matrix
      const end = endOf(matrix, asOf)
      if (typeof end !== 'number') return end
      const members: ScanMember[] = []
      for (const series of matrix.series)
        if (valid(series.close[end])) members.push({ symbol: series.ref, name: series.name })
      return { ok: true, asOf: matrix.calendar[end], members }
    },
    async bars(symbol, asOf, limit) {
      const matrix = await load()
      if ('ok' in matrix) return matrix
      const end = endOf(matrix, asOf)
      if (typeof end !== 'number') return end
      const series = refs(matrix).get(symbol)
      if (!series || !valid(series.close[end]))
        return {
          ok: false,
          error: 'not_in_archive',
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          message: `${matrix.calendar[end]} 这天日线存档里没有 ${symbol}（不是股票，或那天停牌、还没上市）`,
        }
      // 目标日这一根不可用（开高低收缺一个、或不是正数）：这一行取不到，不拿前一根当目标日返回。
      if (!barUsable(series, end))
        return {
          ok: false,
          error: 'invalid_bar',
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          message: `${matrix.calendar[end]} 这天 ${symbol} 的日线不可用（开高低收缺值或不是正数），不拿别的日子顶`,
        }
      const bars: ScanBar[] = []
      // 从新往旧取：上一根取到的（更新的那根）跟这一根中间跳过了日子，就在那根上记 gapBefore。
      let newerAt: number | null = null
      for (let at = end; at >= 0 && bars.length < limit; at--) {
        if (!matrix.stored[at] || !valid(series.close[at]) || !valid(series.open[at])) continue
        if (newerAt !== null && newerAt - at > 1) bars[bars.length - 1]!.gapBefore = true
        newerAt = at
        bars.push({
          time: Date.parse(`${matrix.calendar[at]}T00:00:00Z`),
          open: series.open[at],
          high: series.high[at],
          low: series.low[at],
          close: series.close[at],
          volume: series.volume[at],
          amount: Number.isFinite(series.amount[at]) ? series.amount[at] : null,
          prevClose: valid(series.prev[at]) ? series.prev[at] : null,
        })
      }
      bars.reverse()
      return {
        ok: true,
        asOf: matrix.calendar[end],
        bars,
        prevClose: valid(series.prev[end]) ? series.prev[end] : null,
        gaps: gapsBetween(matrix, series, bars, end),
      }
    },
  }
}

/** 第一根到 asOf 之间有几个交易日缺了（没存档，或这只票那天没行情）；第一根以前的不算。 */
function gapsBetween(matrix: Matrix, series: Series, bars: readonly ScanBar[], end: number): number {
  if (bars.length === 0) return 0
  const first = matrix.calendar.indexOf(new Date(bars[0]!.time).toISOString().slice(0, 10))
  let gaps = 0
  for (let at = first; at <= end; at++) if (!matrix.stored[at] || !valid(series.close[at])) gaps++
  return gaps
}
