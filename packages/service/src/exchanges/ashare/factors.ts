// SPDX-License-Identifier: AGPL-3.0-only
// 复权因子数据集 cn.adjustFactors（#462，给复权开关 #460 用；标准定义在市场包 wire/cn/market.ts）：按需逐只取。
// - 股票：新浪 hfq.js（比例口径的累计因子，直接用）。
// - 基金（ETF、LOF，#2693）：东方财富的分红与拆分折算记录（eastmoney-fund.ts）加不复权日线，按同一个比例口径合成（市场包 fundFactors）。
//   新浪给 ETF 的 hfq.js 不能用：f 恒为 1，s 列有的是累计连乘、有的是最近一次的比例，拆分日也跟成交价对不上（eastmoney-fund.ts 文件头）。
// 新浪限频很严（sina.ts），所以每只一天只问一次：缓存到北京时间换日，同时来的请求共用一次，失败的不留（基金同样）。
// 指数没有除权，直接回空表。取不到的原因照这个连接器别处的写法用中文。

import { fundFactors } from '@katanaview/market/adjust'
import type { Bar } from '@katanaview/market/datafeed'
import { CN_ADJUST_FACTORS } from '@katanaview/market/wire/cn/market'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError } from '../http.ts'
import type { EastmoneyFund } from './eastmoney-fund.ts'
import { beijingDate, dayTime } from './periods.ts'
import type { Sina } from './sina.ts'
import { kindOf, parseRef, refOf } from './symbols.ts'

export const factorsSpec = (): DatasetSpec =>
  describeDataset(CN_ADJUST_FACTORS, {
    refresh: { kind: 'once' },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Sina Finance adjustment factors for stocks; funds are derived from Eastmoney dividend and split records plus unadjusted daily closes (public web data, not an official API)',
    },
  })

export type FactorsOptions = {
  sina: Sina
  /** 基金的分红与拆分折算记录；不给就是基金不支持（报原因，不回一列 1 冒充「没有除权」）。 */
  fund?: EastmoneyFund
  /** 不复权日线（合成基金因子要除息日前一天的收盘价）：[start, end] 之间的。 */
  dailyBars?: (ref: string, start: number, end: number) => Promise<readonly Bar[]>
  now?: () => number
}

/** 基金派现取前收时往前看多少天的日线：除息日前一个交易日最远隔着春节、国庆长假再加几天停牌，60 天够（2015 年后最长的连续休市是 9 天，rules-cn 的日历）。 */
const PREV_CLOSE_WINDOW_DAYS = 60
const DAY = 86_400_000

type Entry = { day: string; table: Promise<DatasetTable> }

export function createFactors(options: FactorsOptions) {
  const now = options.now ?? Date.now
  const cache = new Map<string, Entry>()

  /** 基金：只取今天以前（含）生效的事件（PIT：还没除息的那次前收还不知道），每次派现取它之前一段不复权日线找前收。 */
  async function loadFund(ref: string, code: string) {
    const today = beijingDate(now())
    const events = (await options.fund!.events(code)).filter((event) => event.exDate <= today)
    const bars = new Map<number, Bar>()
    for (const event of events) {
      const end = dayTime(event.exDate) + (event.split !== undefined ? DAY : 0) - 1
      for (const bar of await options.dailyBars!(ref, end - PREV_CLOSE_WINDOW_DAYS * DAY, end)) bars.set(bar.time, bar)
    }
    try {
      return fundFactors(
        events,
        [...bars.values()].sort((a, b) => a.time - b.time),
      )
    } catch (error) {
      // 派现不小于前收这类：记录与日线对不上，当上游数据不对报出来。原因写在 new …Error 里（决策记录 0034）。
      throw new UpstreamError(`东方财富基金分红记录与日线对不上：${(error as Error).message}`, 'format_changed')
    }
  }

  async function load(ref: string): Promise<DatasetTable> {
    const symbol = parseRef(ref)!
    const kind = kindOf(symbol)?.kind
    const factors =
      kind === 'stock' ? await options.sina.factors(symbol) : kind === 'fund' ? await loadFund(ref, symbol.code) : []
    const fetchedAt = now()
    return {
      dataset: CN_ADJUST_FACTORS.id,
      asOf: fetchedAt,
      availableAt: fetchedAt,
      source: { provider: kind === 'fund' ? 'eastmoney' : 'sina', fallback: false },
      rows: factors.map(({ time, factor }) => ({ date: time, factor })),
    }
  }

  return {
    async query(params: Record<string, unknown>): Promise<DatasetTable> {
      const parsed = CN_ADJUST_FACTORS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const symbol = parseRef(parsed.data.symbol)!
      const kind = kindOf(symbol)?.kind
      // 基金要东方财富的分红送配与日线（options.fund、dailyBars）；没接上就明说不支持，不回一列 1 冒充「没有除权」。
      const fundReady = kind === 'fund' && options.fund !== undefined && options.dailyBars !== undefined
      if (kind !== 'stock' && kind !== 'index' && !fundReady) {
        // 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
        const { message } = new Error(`A 股公开数据给不了 ${parsed.data.symbol} 的复权因子（只有股票与 ETF、LOF）`)
        throw new WireError('source_error', message, { code: 'source_unsupported', text: message })
      }
      const ref = refOf(symbol)
      const day = beijingDate(now())
      let entry = cache.get(ref)
      if (!entry || entry.day !== day) {
        for (const [key, old] of cache) if (old.day !== day) cache.delete(key)
        const created: Entry = { day, table: load(ref) }
        entry = created
        cache.set(ref, created)
        created.table.catch(() => {
          if (cache.get(ref) === created) cache.delete(ref)
        })
      }
      try {
        return await entry.table
      } catch (error) {
        if (!(error instanceof UpstreamError)) throw error
        throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
      }
    },
  }
}
