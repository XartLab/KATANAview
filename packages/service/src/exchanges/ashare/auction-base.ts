// SPDX-License-Identifier: AGPL-3.0-only
// 竞价基准 cn.auctionBase（#2762，标准定义在 market wire/cn/auction-base.ts）：交易日 D 的竞价评分要的 D−1 收盘、D−1 成交额、
// D−5…D−1 的日均成交额与 D−1 收盘时的连续涨停数，由全市场日线存档（day-bars.ts）算；涨停用规则表的涨停价、半分钱容差（day-bars-calc.ts 的 limitStates），
// 一行的算法是市场包的 auctionBaseOf，模拟源跑同一份。D 的基准在 D−1 收盘后就有，所以今天 09:25 之前点名要今天的也给。

import { auctionBaseOf, AUCTION_BASE_DAYS } from '@katanaview/market/cn-auction-score'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_AUCTION_BASE } from '@katanaview/market/wire/cn/auction-base'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { STATE, type Matrix } from './day-bars-calc.ts'
import { beijingDate } from './periods.ts'
import { closeOf, PoolUnavailableError, tradeDate } from './pools.ts'

export const auctionBaseSpec = (): DatasetSpec =>
  describeDataset(CN_AUCTION_BASE, {
    refresh: { kind: 'once' },
    origin: {
      provider: 'tdx',
      official: false,
      note: 'Computed from the local archive of Tongdaxin end-of-day packages: previous close, previous and 5-day average turnover, previous limit-up streak',
    },
  })

/** 要哪一天的基准：不写同 cn.auction（今天过了 09:25 是今天，否则上一个交易日）；写了的不能是以后、要是交易日，09:25 之前的今天也给。 */
export function auctionBaseDate(requested: string | undefined, now: number): string {
  if (requested === undefined) return tradeDate(undefined, now)
  if (requested > beijingDate(now)) throw new PoolUnavailableError('not_ready', `${requested} 还没到，没有这一天的数据`)
  if (!isTradingDay(requested, 'cn')) throw new PoolUnavailableError('non_trading_day', `${requested} 不是交易日`)
  return requested
}

const number = (value: number | undefined) => (value !== undefined && Number.isFinite(value) ? value : null)

/** 交易日 date 的竞价基准表。states 是 limitStates 的结果（同一份矩阵）。D−1 没有存档时回原因，不拿更早的一天顶。 */
export function auctionBaseTable(
  matrix: Matrix,
  states: readonly Uint8Array[],
  date: string,
  now: number,
): DatasetTable {
  const prev = previousTradingDay(date, 'cn')
  const end = matrix.calendar.indexOf(prev)
  if (end < 0 || !matrix.stored[end])
    throw new PoolUnavailableError(
      'source_unsupported',
      `${prev} 没有全市场日线存档，算不了 ${date} 的竞价基准（只存最近 260 个交易日，没存到的日子补不回来）`,
    )
  const firstStored = matrix.stored.indexOf(true)
  const rows = matrix.series.map((series, at): DatasetRow => {
    const days = []
    for (let day = Math.max(0, end - AUCTION_BASE_DAYS + 1); day <= end; day++)
      days.push({ close: number(series.close[day]), amount: number(series.amount[day]) })
    const row = states[at]
    let streak: number | null = null
    if (number(series.close[end]) !== null) {
      streak = 0
      for (let day = end; day >= 0 && row[day] === STATE.up; day--) streak++
    }
    // 存档开头之后才有行情的票是新上市的：第一天有收盘的交易日当上市日（同 day-bars-calc.ts limitStates 的判法）。
    const first = series.close.findIndex((value) => Number.isFinite(value) && value > 0)
    const listedOn = first > firstStored && first <= end ? matrix.calendar[first] : null
    return { symbol: series.ref, name: series.name, ...auctionBaseOf(days, streak, listedOn) }
  })
  return {
    dataset: CN_AUCTION_BASE.id,
    asOf: closeOf(prev),
    availableAt: now,
    source: { provider: 'tdx', fallback: false },
    rows,
  }
}
