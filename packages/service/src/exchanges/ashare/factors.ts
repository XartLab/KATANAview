// SPDX-License-Identifier: AGPL-3.0-only
// 复权因子数据集 cn.adjustFactors：股票用新浪 hfq.js；ETF、LOF 用东方财富分红与拆分记录加不复权日线合成（市场包 fundFactors）。
// 每只一天只问一次，缓存到北京时间换日；指数没有除权，回空表。

import { isBackground } from '../../priority.ts'
import { fundFactors, type FundEvent } from '@katanaview/market/adjust'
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
  /**
   * 不复权日线里开盘时间 ≤ end 的最后一根（合成基金因子要生效日前一个交易日的收盘价）；没有就是空数组。
   * 要往前一直找到为止（停牌几个月也要找到停牌前那根），不是只看一段窗口。
   */
  dailyBars?: (ref: string, end: number) => Promise<readonly Bar[]>
  now?: () => number
}

const DAY = 86_400_000

/** 一次基金事件的生效时刻：派现是除息日，拆分折算是折算日的下一天（市场包 fundFactors 的约定，两边要一致）。 */
const effectiveTime = (event: FundEvent) => dayTime(event.exDate) + (event.split !== undefined ? DAY : 0)

type Entry = { day: string; table: Promise<DatasetTable> }

export function createFactors(options: FactorsOptions) {
  const now = options.now ?? Date.now
  const cache = new Map<string, Entry>()

  /**
   * 基金：PIT，只取生效时刻在今天以前（含）的事件——按实际生效时刻比，不按原始日期：折算日当天折算还没生效，
   * 算进去会让前复权的基准提前变成新因子，当天的旧价被缩放。
   * 每次事件的前收是生效前最后一根不复权日线，往前一直找（停牌几个月也要找到停牌前那根，不能因为隔得远就跳过这次）。
   * 一根都找不到，说明这次事件早于这个源的第一根日线（510300 2012-05-11 折算、05-28 才上市，2026-12-06 实测）：
   * 它只乘在更早的柱上，这个源里没有那些柱；前复权是 cum ÷ total，同乘一个数不变，所以跳过不影响任何一根的复权价。
   */
  async function loadFund(ref: string, code: string) {
    const today = dayTime(beijingDate(now()))
    const events = (await options.fund!.events(code)).filter((event) => effectiveTime(event) <= today)
    const bars = new Map<number, Bar>()
    for (const event of events) {
      const [prev] = (await options.dailyBars!(ref, effectiveTime(event) - 1)).slice(-1)
      if (prev) bars.set(prev.time, prev)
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

  async function load(ref: string, signal?: AbortSignal): Promise<DatasetTable> {
    const symbol = parseRef(ref)!
    const kind = kindOf(symbol)?.kind
    const factors =
      kind === 'stock'
        ? await options.sina.factors(symbol, signal)
        : kind === 'fund'
          ? await loadFund(ref, symbol.code)
          : []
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
    async query(params: Record<string, unknown>, signal?: AbortSignal): Promise<DatasetTable> {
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
      // 后台查询（持仓提醒查除权）自己取、带自己的取消信号：图表不搭它的车，免得跟着排后面、跟着被取消。取回来照样进缓存。
      const alone = isBackground() && entry?.day !== day
      if (alone) entry = { day, table: load(ref, signal) }
      else if (!entry || entry.day !== day) {
        for (const [key, old] of cache) if (old.day !== day) cache.delete(key)
        const created: Entry = { day, table: load(ref) }
        entry = created
        cache.set(ref, created)
        created.table.catch(() => {
          if (cache.get(ref) === created) cache.delete(ref)
        })
      }
      try {
        const table = await entry.table
        if (alone && cache.get(ref)?.day !== day) cache.set(ref, entry)
        return table
      } catch (error) {
        if (!(error instanceof UpstreamError)) throw error
        throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
      }
    },
  }
}
