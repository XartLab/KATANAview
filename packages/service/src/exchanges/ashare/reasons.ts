// SPDX-License-Identifier: AGPL-3.0-only
// 涨停原因数据集 cn.limitUpReasons（#447；标准定义在市场包 wire/cn/pools.ts）：同花顺涨停揭秘（ths.ts），按交易日取，定了的那天走每日存档。
// 日子的核对同涨停四池（pools.ts 的 tradeDate）；上游拿别的日子顶上时当作这一天没有数据。

import { cnThemeMatrixRows, cnThemeRows, themeMatrixDays } from '@katanaview/market/cn-themes'
import { CN_LIMIT_UP_REASONS } from '@katanaview/market/wire/cn/pools'
import { CN_THEME_MATRIX, CN_THEMES } from '@katanaview/market/wire/cn/themes'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { createArchive, type Archive } from './archive.ts'
import { closeOf, PoolUnavailableError, tradeDate } from './pools.ts'
import type { Ths } from './ths.ts'

export const reasonsSpec = (): DatasetSpec =>
  describeDataset(CN_LIMIT_UP_REASONS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'ths',
      official: false,
      note: 'Tonghuashun limit-up pool with reasons (public web data, not an official API); no Beijing Stock Exchange',
    },
  })

/** 题材热点（cn.themes）：由涨停原因算的，来源标注同涨停原因那张表。 */
export const themesSpec = (): DatasetSpec =>
  describeDataset(CN_THEMES, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'ths',
      official: false,
      note: 'Derived from the Tonghuashun limit-up reasons: each reason is split on "+" into themes and the limit-ups are counted per theme (public web data, not an official API); no Beijing Stock Exchange',
    },
  })

/** 题材轮动矩阵（cn.themeMatrix）：最近 5 个交易日的题材热点并成一张表；来源标注同题材热点。 */
export const themeMatrixSpec = (): DatasetSpec =>
  describeDataset(CN_THEME_MATRIX, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'ths',
      official: false,
      note: 'Derived from the Tonghuashun limit-up reasons of the last 5 trading days: limit-ups per theme per day (public web data, not an official API); no Beijing Stock Exchange',
    },
  })

export type ReasonsOptions = { ths: Ths; now?: () => number; archive?: Archive }

export function createLimitUpReasons(options: ReasonsOptions) {
  const now = options.now ?? Date.now
  const archive = options.archive ?? createArchive({ now })

  async function load(date: string, signal?: AbortSignal): Promise<DatasetTable> {
    const result = await options.ths.limitUpPool(date, signal)
    if (result.kind === 'otherDay')
      throw new PoolUnavailableError('non_trading_day', `同花顺没有 ${date} 的涨停池（回的是 ${result.date} 的）`)
    // 同四池：收盘后（或往日）描述的是那天 15:00，盘中是此刻。
    const asOf = Math.min(now(), closeOf(date))
    return {
      dataset: CN_LIMIT_UP_REASONS.id,
      asOf,
      availableAt: asOf,
      source: { provider: 'ths', fallback: false },
      rows: result.rows,
    }
  }

  const reasons = {
    /** 某个交易日（不写是今天）的涨停原因。参数已由调用方核对过。 */
    query(requested: string | undefined, signal?: AbortSignal): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      return archive.through(CN_LIMIT_UP_REASONS.id, date, () => load(date, signal))
    },
    /** 某个交易日的题材热点：取同一张涨停原因表（同样走存档）按「+」拆题材归并；asOf、availableAt、来源跟着那张表，派生的不另存档。 */
    async themes(requested: string | undefined, signal?: AbortSignal): Promise<DatasetTable> {
      const table = await reasons.query(requested, signal)
      return { ...table, dataset: CN_THEMES.id, rows: cnThemeRows(table.rows) }
    },
    /**
     * 最近 5 个交易日的题材矩阵：每天取同一张涨停原因表（走存档），一天取不到就那天的格子空着（不写 0）；
     * 5 天一天都没取到才算失败。来源跟所选那天的那张表（没取到就跟最近取到的那天）；asOf、availableAt 一律是所选那天
     * （收盘或此刻），因为列头由 asOf 按交易日往前数，借最后取到那天的 asOf 会把五列整体错一天（#3150 评审）。
     */
    async themeMatrix(requested: string | undefined, signal?: AbortSignal): Promise<DatasetTable> {
      const selected = tradeDate(requested, now())
      const days = themeMatrixDays(selected)
      const tables = await Promise.allSettled(days.map((day) => reasons.query(day, signal)))
      const last = tables[tables.length - 1]
      if (tables.every((table) => table.status === 'rejected')) throw (last as PromiseRejectedResult).reason
      const fulfilled = [...tables].reverse().find((table) => table.status === 'fulfilled')
      const base = (fulfilled as PromiseFulfilledResult<DatasetTable>).value
      const asOf = Math.min(now(), closeOf(selected))
      return {
        ...base,
        asOf,
        availableAt: asOf,
        dataset: CN_THEME_MATRIX.id,
        rows: cnThemeMatrixRows(tables.map((table) => (table.status === 'fulfilled' ? table.value.rows : null))),
      }
    },
  }
  return reasons
}
