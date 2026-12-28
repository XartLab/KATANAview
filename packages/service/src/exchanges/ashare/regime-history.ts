// SPDX-License-Identifier: AGPL-3.0-only
// 市场环境走势 cn.regimeHistory（标准定义在 market wire/cn/history.ts，算法在市场包 cn-regime.ts，照 tick-stock-panel 的市场环境页）：
// 一个交易日一行，全部由本机的存档算，不碰上游的全市场接口。
// - 读数：全市场日线存档（day-bars.ts）里那天的每只股票，涨跌停由 day-bars-calc.ts 的 limitStates 判（同情绪走势推算的那一套）；
// - 指数涨幅：上证指数（000001.XSHG）的日线，走 A 股行情源的日线（有块缓存）；取不到时那几天按原实现补 0，missing 写明；
// - 阶段要整段平滑：从日线存档的头一天判起，再截最后 days 天，所以存档越长，前面几天的阶段越稳。
// 缺哪天的日线，那天的行各列是 null、missing 写原因，行照样在。

import { regimeRows, type RegimeDay } from '@katanaview/market/cn-regime-rows'
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_REGIME_HISTORY } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { endIndex, type Matrix, type regimeDayAt } from './day-bars-calc.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'

const DEFAULT_DAYS = 120

/** 指数日线 → 每个交易日的涨幅（%）。前一根不是上一个交易日（日线缺天）的那天不给涨幅，不拿跨天的收盘顶前收。 */
export function indexChangesOf(bars: readonly { time: number; close: number }[]): Map<string, number> {
  const changes = new Map<string, number>()
  for (let at = 1; at < bars.length; at++) {
    const date = beijingDate(bars[at]!.time)
    if (beijingDate(bars[at - 1]!.time) !== previousTradingDay(date, 'cn')) continue
    const before = bars[at - 1]!.close
    if (before > 0) changes.set(date, (bars[at]!.close / before - 1) * 100)
  }
  return changes
}

export const regimeHistorySpec = (): DatasetSpec =>
  describeDataset(CN_REGIME_HISTORY, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Computed from this machine’s archive of daily bars with tick-stock-panel’s regime and sentiment-cycle rules; the SSE Composite comes from the daily bars feed',
    },
  })

export type RegimeHistoryOptions = {
  /** 全市场日线矩阵（index.ts 里缓存着）。 */
  matrix: () => Promise<Matrix>
  /** 一天的读数（regimeDayAt，指数涨幅先空着）；要在全市场的队里一天一段地算、记住结果（heavy-queue.ts），不然一次两百多天会卡住服务。 */
  day: (matrix: Matrix, end: number) => Promise<ReturnType<typeof regimeDayAt>>
  /** 上证指数每个交易日的涨幅（%），键是 YYYY-MM-DD；取不到抛错。 */
  indexChanges: () => Promise<ReadonlyMap<string, number>>
  now?: () => number
}

export function createRegimeHistory(options: RegimeHistoryOptions) {
  const now = options.now ?? Date.now
  return {
    /** 到 end 为止（不写是存档里最后一天）的 days 个交易日，从早到晚。 */
    async query(days = DEFAULT_DAYS, end?: string): Promise<DatasetTable> {
      const matrix = await options.matrix()
      const last = endIndex(matrix, end)
      if (last === null)
        throw new WireError('source_error', end ? `日线存档里没有 ${end}` : '日线存档还是空的', {
          code: 'not_ready',
          text: end ? `日线存档里没有 ${end}` : '日线存档还是空的，后台回补完再看',
        })
      let index: ReadonlyMap<string, number> | null = null
      try {
        index = await options.indexChanges()
      } catch {
        index = null
      }
      const regimeDays: RegimeDay[] = []
      for (let at = 0; at <= last; at++) {
        const date = matrix.calendar[at]!
        const indexChange = index?.get(date) ?? null
        const day = await options.day(matrix, at)
        // oxlint-disable katana-i18n/no-cjk-literal -- 缺什么、哪些数是补的，给人看的原因，不进界面的翻译（同情绪走势）
        if (!day) {
          regimeDays.push({
            date,
            metrics: null,
            ladder: null,
            broken: null,
            limitDown: null,
            missing: ['没有这天的日线存档'],
          })
          continue
        }
        const missing: string[] = []
        if (indexChange === null) missing.push('取不到上证指数这天或前一个交易日的收盘，趋势子分按 0 涨幅算')
        if (day.metrics.upShare === null) missing.push('没有算得出涨跌的股票，涨跌占比按 50%、涨幅按 0 算')
        if (day.metrics.sealRate === null) missing.push('当天没有涨停也没有炸板，封板率按 0.5 算')
        if (day.metrics.aboveMa20 === null) missing.push('日线存档不够 20 天，站上 20 日线比例按 0.5 算')
        // oxlint-enable katana-i18n/no-cjk-literal
        regimeDays.push({ date, ...day, metrics: { ...day.metrics, indexChange }, missing })
      }
      const rows = regimeRows(regimeDays, days)
      const lastDate = matrix.calendar[last]!
      return {
        dataset: CN_REGIME_HISTORY.id,
        asOf: closeOf(lastDate),
        availableAt: now(),
        source: { provider: 'local-archive', fallback: false },
        rows,
      }
    },
  }
}
