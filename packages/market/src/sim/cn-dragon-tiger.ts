// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simTradeDate } from './cn-pools'
import { previousTradingDay } from '../rules'
import { dragonTigerDayRows, dragonTigerStockRows, seatKindOf, seatShortOf } from '../cn-dragon-tiger-derived'
import {
  CN_DRAGON_TIGER,
  CN_DRAGON_TIGER_DATASETS,
  CN_DRAGON_TIGER_DAY,
  CN_DRAGON_TIGER_SEAT_TRADES,
  CN_DRAGON_TIGER_STOCKS,
} from '../wire/cn/dragon-tiger'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import { B7, LISTINGS, NORTHBOUND_SH, NORTHBOUND_SZ, type SimListing, type SimSeat } from './cn-dragon-tiger-data'

// 模拟 A 股的龙虎榜（#628）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/dragon-tiger.ts）：模拟 A 股的六个品种都上榜，其中一只同一天有两条上榜原因（两行），
// 席位表买卖各五个，有机构专用、北向与营业部（#2663 加多，Top5 与席位透视才有东西看）。数是写死的，同一天取两次逐项相等；日子的核对同涨停四池（simTradeDate）。

const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'

/** 能力声明里的两项。 */
export const simCnDragonTigerSpecs = (): DatasetSpec[] =>
  CN_DRAGON_TIGER_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 300 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnDragonTiger = (dataset: string): boolean =>
  CN_DRAGON_TIGER_DATASETS.some((definition) => definition.id === dataset)

const byCode = (code: string) => SIM_INSTRUMENTS.find((instrument) => instrument.code === code)!

/**
 * 往前翻的日子换一份榜（#2663 浏览器里看到：原来每天是同一份，席位透视点日期翻过去，上面几张表一点没变）。
 * 最近一个模拟交易日（不写日期时给的那天）是 LISTINGS 原样；往前第 k 个交易日按 v = k mod 5 变：v 为 0 原样，
 * 否则少一只票（第 v 只）、席位金额与日榜净买入按 1 − 0.12v 缩（取整到万）。每天固定，同一天取两次逐项相等。
 * v 为 2 的那天 B7（90007，「北京分公司」两家重名里的一家）整天没上榜：另一家 90009 那天简称不重名，药丸上只写「北京分公司」，
 * 演示营业部的显示名随当天的榜变（#2958 Codex P2：选择按名字存，翻到这天就对不上）。
 */
const SIM_VARIANTS = 5
function listingsOn(variant: number): readonly SimListing[] {
  if (variant === 0) return LISTINGS
  const scale = 1 - 0.12 * variant
  const cut = (amount: number) => Math.round((amount * scale) / 1e4) * 1e4
  const side = (list: SimListing['buy']) =>
    list.filter(([seat]) => variant !== 2 || seat !== B7).map(([seat, amount]) => [seat, cut(amount)] as const)
  return LISTINGS.filter((_, at) => at !== variant).map((listing) => ({
    ...listing,
    net: cut(listing.net),
    buy: side(listing.buy),
    sell: side(listing.sell),
  }))
}

/** date 是最近一个模拟交易日 latest 往前第几个交易日（latest 本身是 0）；翻不到（比 latest 晚，或往前一年多）按 0 算。 */
function daysBack(date: string, latest: string): number {
  let at = latest
  for (let k = 0; k < 400; k++) {
    if (at === date) return k
    if (at < date) return 0
    at = previousTradingDay(at, 'cn')
  }
  return 0
}

function board(listing: SimListing, reason: string): DatasetRow {
  const instrument = byCode(listing.code)
  const price = instrument.sim.price
  const netBuy = listing.net
  const buy = 3e8 + Math.max(netBuy, 0)
  const sell = buy - netBuy
  return {
    symbol: instrument.ref,
    name: instrument.name ?? instrument.code,
    reason,
    price,
    changePercent: listing.change,
    netBuyAmount: netBuy,
    buyAmount: buy,
    sellAmount: sell,
    dealAmount: buy + sell,
    amount: 2e9,
    netBuyRatio: Math.round((netBuy / 2e9) * 10_000) / 100,
    dealRatio: Math.round(((buy + sell) / 2e9) * 10_000) / 100,
    turnoverRate: 12.5,
    floatMarketCap: Math.round(price * 1e9),
    // 上榜后涨幅：最近一天上榜的还没有，这里统一给 1 日和 2 日没有（null），后面的有。
    change1d: null,
    change2d: null,
    change5d: 4.2,
    change10d: -1.1,
  }
}

/** 一个席位在另一边顺手的小额（真实源里买入榜的席位也常有一点卖出）：主额的 2%，取整到万。 */
const minor = (amount: number) => Math.round((amount * 0.02) / 1e4) * 1e4

function seatRows(symbol: string, listings: readonly SimListing[] = LISTINGS): DatasetRow[] {
  const listing = listings.find((item) => byCode(item.code).ref === symbol)
  if (!listing) return []
  const north = symbol.endsWith('.XSHG') ? NORTHBOUND_SH : NORTHBOUND_SZ
  // 同一个席位在两边都上了榜（第一只的 B2）：两行的买、卖、净额一样（买入额取买入榜的、卖出额取卖出榜的），照真实源。
  const amountIn = (side: 'buy' | 'sell', seat: SimSeat) => listing[side].find(([item]) => item === seat)?.[1]
  return listing.reasons.flatMap((reason) =>
    (['buy', 'sell'] as const).flatMap((side) =>
      listing[side].map(([entry, amount], at): DatasetRow => {
        const seat: SimSeat =
          entry === 'north'
            ? { name: north, code: '8000' + (north === NORTHBOUND_SH ? '1' : '2'), times: 875, rise: 38.4 }
            : entry
        const bought = entry === 'north' ? undefined : amountIn('buy', entry)
        const sold = entry === 'north' ? undefined : amountIn('sell', entry)
        const pair = bought !== undefined && sold !== undefined
        const buyAmount = pair ? bought : side === 'buy' ? amount : minor(amount)
        const sellAmount = pair ? sold : side === 'sell' ? amount : minor(amount)
        return {
          symbol,
          side,
          rank: at + 1,
          seat: seat.name,
          seatShort: seatShortOf(seat.name, seatKindOf(seat.name, seat.code === '0')),
          seatCode: seat.code,
          institution: seat.code === '0',
          buyAmount,
          buyRatio: Math.round((buyAmount / 2e9) * 10_000) / 100,
          sellAmount,
          sellRatio: Math.round((sellAmount / 2e9) * 10_000) / 100,
          netAmount: buyAmount - sellAmount,
          reason,
          kind: seatKindOf(seat.name, seat.code === '0'),
          buyTimes3m: seat.times,
          riseRate3d: seat.rise,
        }
      }),
    ),
  )
}

/** 席位透视往前看几个模拟交易日：五天（一周）够翻历史日、够把表撑出几屏，不追求跟真实源的 30 个自然日一样多。 */
const SIM_TRADE_DAYS = 5

/** 某个模拟交易日的日榜与全日席位（按 listingsOn 那天的榜）。 */
function dayTables(date: string, latest: string): { daily: DatasetRow[]; day: DatasetRow[] } {
  const listings = listingsOn(daysBack(date, latest) % SIM_VARIANTS)
  const daily = listings.flatMap((listing) => listing.reasons.map((reason) => board(listing, reason)))
  const refs = listings.map((listing) => byCode(listing.code).ref)
  return { daily, day: dragonTigerDayRows(daily, new Map(refs.map((ref) => [ref, seatRows(ref, listings)]))) }
}

/**
 * 一个营业部近几个交易日的上榜（席位透视，#2663）：每一天都是那天的全日席位里它的那几行（跟那天的别的表对得上，点日期翻过去看到的一样）。新的在前。
 */
function seatTrades(date: string, latest: string, seat: string | undefined): DatasetRow[] {
  if (!seat) return []
  let at = date
  const rows: DatasetRow[] = []
  for (let k = 0; k < SIM_TRADE_DAYS; k++) {
    if (k > 0) at = previousTradingDay(at, 'cn')
    const { daily, day } = dayTables(at, latest)
    for (const row of day) {
      if (row.seatCode !== seat) continue
      const stock = daily.find((item) => item.symbol === row.symbol)
      rows.push({
        date: at,
        symbol: row.symbol,
        name: row.name,
        reason: stock?.reason ?? null,
        changePercent: stock?.changePercent ?? null,
        buyAmount: row.buyAmount,
        sellAmount: row.sellAmount,
        netAmount: row.netAmount,
        seat: row.seat,
        seatCode: row.seatCode,
      })
    }
  }
  return rows
}

/** 取一张模拟龙虎榜；参数不对抛 invalid_request。 */
export async function querySimCnDragonTiger(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = CN_DRAGON_TIGER_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const { date: requested, symbol, seat } = parsed.data as { date?: string; symbol?: string; seat?: string }
  const date = simTradeDate(now, requested)
  const asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * 3_600_000)
  let rows: DatasetRow[]
  // 往前的日子换一份榜（listingsOn）；最近一个模拟交易日是 LISTINGS 原样。
  const latest = simTradeDate(now, undefined)
  const variant = daysBack(date, latest) % SIM_VARIANTS
  // 全日席位与上榜个股（#2463）：跟真实源同一份算法（cn-dragon-tiger-derived.ts），拼的是那天的模拟席位。
  // 第一只在模拟涨停池里（2 连板、有题材），第三只首板，别的不在：封板是 false、连板与题材是 null。
  const { daily, day: seatsOfDay } = dayTables(date, latest)
  const listed = LISTINGS.map((listing) => byCode(listing.code).ref)
  const day = () => seatsOfDay
  if (dataset === CN_DRAGON_TIGER.id) rows = daily
  else if (dataset === CN_DRAGON_TIGER_DAY.id) rows = day()
  else if (dataset === CN_DRAGON_TIGER_STOCKS.id)
    rows = dragonTigerStockRows(daily, day(), {
      streaks: new Map([
        [listed[0]!, 2],
        [listed[2]!, 1],
      ]),
      themes: new Map([
        [listed[0]!, 'Sim theme'],
        [listed[2]!, 'Sim theme with a fairly long name for narrow cells'],
      ]),
    })
  else if (dataset === CN_DRAGON_TIGER_SEAT_TRADES.id) rows = seatTrades(date, latest, seat)
  else {
    const known = SIM_INSTRUMENTS.find((instrument) => instrument.ref === symbol)
    // 不是 A 股的品种（图表默认的模拟加密品种）：跟真实源一样回一句人话，不是校验库的报错。
    if (!symbol || !/^\d{6}\.(XSHG|XSHE|BJSE)$/.test(symbol))
      throw new WireError('invalid_request', `参数不对：${symbol ?? ''} 不是 A 股股票，龙虎榜只有 A 股`)
    // 模拟的席位只给上了日榜的票，别的票这一天没上榜，是空表（跟真实源一样，不编席位）。
    rows = known ? seatRows(known.ref, listingsOn(variant)) : []
  }
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}
