// SPDX-License-Identifier: AGPL-3.0-only
// 主线排行 cn.mainline（#2688，标准定义在 market wire/cn/mainline.ts，算法在 cn-mainline.ts）：每天的涨停原因（cn.limitUpReasons，题材）
// 加涨停池（cn.limitUp，连板数），一天一天按题材算主线分。两张表都走每日存档（archive.ts）：收盘后存一份，往日先读存档；
// 上游只留约 30 天，装机前、或服务那天没开着又过了 30 天的日子取不到，那天写占位行与原因，不补不插值。
// - 往日回放（PIT）：窗口只到所选那天（date），之后的日子一天都不取；所选那天还没收盘时用的是当时的盘中数，表的 asOf 是此刻。
// - 涨停池取不到、涨停原因取到的日子照样算，板数退回涨停原因里的「N天M板」，missing 写明。
// - 取不到的往日（已收盘的）30 分钟内不再问上游（同 daily.ts 的 RETRY_MS），免得每次打开都把 30 天问一遍。

import { cnMainlineRows, mainlineStocks, type MainlineDayInput } from '@katanaview/market/cn-mainline'
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_MAINLINE } from '@katanaview/market/wire/cn/mainline'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { settledAt } from './archive.ts'
import { closeOf, tradeDate } from './pools.ts'

/** 不写 days 时看几天：10。依据：issue #2688 的实现决定（界面默认近 10 个交易日）。 */
const DEFAULT_DAYS = 10
/** 取不到的往日多久内不再问上游：同 daily.ts 的 RETRY_MS（30 分钟，#447）。 */
const RETRY_MS = 30 * 60_000

export const mainlineSpec = (): DatasetSpec =>
  describeDataset(CN_MAINLINE, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'ths',
      official: false,
      note: 'Built from the Tonghuashun limit-up reasons (themes) and the Eastmoney limit-up pool (consecutive boards), day by day from this machine’s daily archive; upstream keeps about 30 days, days that were never stored are empty',
    },
  })

export type MainlineOptions = {
  /** 某个交易日的涨停原因表（走存档）；取不到抛带原因的错。 */
  reasons: (date: string) => Promise<DatasetTable>
  /** 某个交易日的涨停池（走存档）。 */
  limitUp: (date: string) => Promise<DatasetTable>
  now?: () => number
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createMainline(options: MainlineOptions) {
  const now = options.now ?? Date.now
  /** 往日取不到的原因与时刻。 */
  const failed = new Map<string, { at: number; reason: string }>()

  async function day(date: string): Promise<MainlineDayInput> {
    const at = now()
    const known = failed.get(date)
    if (known && at - known.at < RETRY_MS) return { date, stocks: null, missing: known.reason }
    const [reasons, limitUp] = await Promise.allSettled([options.reasons(date), options.limitUp(date)])
    if (reasons.status === 'rejected') {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译（同 sentiment-history.ts）
      const reason = `没有这一天的涨停原因（本机没存档，上游只留约 30 天）：${messageOf(reasons.reason)}`
      if (at >= settledAt(date)) failed.set(date, { at, reason })
      return { date, stocks: null, missing: reason }
    }
    failed.delete(date)
    if (limitUp.status === 'rejected')
      return {
        date,
        stocks: mainlineStocks(reasons.value.rows, null),
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        note: '没有这一天的涨停池，板数按涨停原因里的「N天M板」估',
      }
    return { date, stocks: mainlineStocks(reasons.value.rows, limitUp.value.rows) }
  }

  return {
    /** 到 requested（不写是最近一个有数据的交易日）为止的 days 个交易日，从早到晚；日子不对照涨停池的规矩抛错（还没到、不是交易日）。 */
    async query(days = DEFAULT_DAYS, requested?: string): Promise<DatasetTable> {
      const at = now()
      const end = tradeDate(requested, at)
      const dates = [end]
      while (dates.length < days) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
      const inputs = await Promise.all(dates.map(day))
      const asOf = Math.min(at, closeOf(end))
      return {
        dataset: CN_MAINLINE.id,
        asOf,
        availableAt: asOf,
        source: { provider: 'ths', fallback: false },
        rows: cnMainlineRows(inputs),
      }
    },
  }
}
