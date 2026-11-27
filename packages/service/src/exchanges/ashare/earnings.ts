// SPDX-License-Identifier: AGPL-3.0-only
// 赚钱效应与强弱对比 cn.earnings（#2423，标准定义在 market wire/cn/earnings.ts，算法与口径出处在市场包 cn-earnings.ts）：一个交易日一行，从本机的存档里算，不碰上游。
// - 涨停对比、昨日涨停股与分段图：读每日存档（archive.ts）里那天的涨停四池；
// - 市值分档涨幅、上涨家数占比、上证涨跌幅：读日序列存档（day-series.ts）里那天收盘后存下的全市场快照、涨跌分布、分时（装机以后才有）。
// 缺哪一块那几列是 null，missing 写原因；行照样在，不拿别的日子顶、不插值。涨停增幅比的是前一个有涨停四池存档的日子（窗口开头多取一天做基准）。

import { earningsRow } from '@katanaview/market/cn-earnings'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_EARNINGS } from '@katanaview/market/wire/cn/earnings'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { settledAt } from './archive.ts'
import { wantedDays } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'

const POOLS = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const
const DEFAULT_DAYS = 30
const SH_COMPOSITE = '000001.XSHG'

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
const NO_POOLS = '没有涨停四池的存档'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const NO_BREADTH = '没有涨跌分布的存档（没有上涨家数占比，技术面没分）'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const NO_SNAPSHOT = '没有全市场快照的存档（没有市值分档涨幅）'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const NO_INTRADAY = '没有分时的存档（没有上证涨跌幅，资金面没分）'

export const earningsSpec = (): DatasetSpec =>
  describeDataset(CN_EARNINGS, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Built from this machine’s daily archives (limit-up pools, stored snapshots, breadth and intraday); days that were never stored are empty',
    },
  })

export type EarningsOptions = { archive: Archive; series?: SeriesStore; now?: () => number }

export function createEarnings(options: EarningsOptions) {
  const now = options.now ?? Date.now

  async function load(date: string) {
    const tables = await Promise.all(POOLS.map((pool) => options.archive.read(date, pool)))
    const lost = tables.some((table) => !table)
    const get = async (key: string) => (options.series ? (await options.series.get(date, key))?.table : undefined)
    const [breadth, snapshot, intraday] = await Promise.all([get('cn.breadth'), get('cn.snapshot'), get('cn.intraday')])
    const sh = intraday?.rows.filter((row) => row.symbol === SH_COMPOSITE).at(-1)
    const indexChange = typeof sh?.changePercent === 'number' ? sh.changePercent : null
    return { date, tables: lost ? null : tables.map((table) => table!.rows), breadth, snapshot, indexChange }
  }

  return {
    /** 最近 days 个已收盘的交易日（含今天，今天 15:05 之后才算），从早到晚。 */
    async query(days = DEFAULT_DAYS): Promise<DatasetTable> {
      const at = now()
      const today = beijingDate(at)
      const latest = isTradingDay(today, 'cn') && at >= settledAt(today) ? today : previousTradingDay(today, 'cn')
      // 多取一天：窗口第一天的涨停增幅要比前一天。
      const dates = wantedDays(latest, days + 1).reverse()
      const loaded = await Promise.all(dates.map(load))
      const rows: DatasetRow[] = []
      let previous: number | null = null
      for (const item of loaded) {
        const missing: string[] = []
        let row: DatasetRow
        if (item.tables) {
          const [limitUp, broken, limitDown, prevLimitUp] = item.tables
          row = earningsRow({
            limitUp: limitUp!,
            broken: broken!,
            limitDown: limitDown!,
            prevLimitUp: prevLimitUp!,
            prevDayLimitUp: previous,
            snapshot: item.snapshot?.rows ?? null,
            breadth: item.breadth?.rows[0] ?? null,
            indexChange: item.indexChange,
          })
          previous = limitUp!.length
        } else {
          missing.push(NO_POOLS)
          row = Object.fromEntries(CN_EARNINGS.fields.map((entry) => [entry.name, null]))
        }
        if (!item.breadth) missing.push(NO_BREADTH)
        if (!item.snapshot) missing.push(NO_SNAPSHOT)
        if (item.indexChange === null) missing.push(NO_INTRADAY)
        rows.push({ ...row, date: item.date, missing: missing.length > 0 ? missing.join('; ') : null })
      }
      const last = dates.at(-1)
      return {
        dataset: CN_EARNINGS.id,
        asOf: last ? closeOf(last) : at,
        availableAt: at,
        source: { provider: 'local-archive', fallback: false },
        rows: rows.slice(1),
      }
    },
  }
}
