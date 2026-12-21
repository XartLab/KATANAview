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

// 席位名照真实源的写法（券商全称 + 地名 + 证券营业部）拼，券商叫「模拟证券」，一看就不是真的；用码点拼，这个文件不进翻译也不放中文字面量。
const cp = (...points: number[]) => String.fromCodePoint(...points)
/** 模拟证券股份有限公司 / 模拟证券有限责任公司（两种公司全称，简称都要能去掉）。 */
const MOCK = cp(0x6a21, 0x62df, 0x8bc1, 0x5238, 0x80a1, 0x4efd, 0x6709, 0x9650, 0x516c, 0x53f8)
const MOCK_LLC = cp(0x6a21, 0x62df, 0x8bc1, 0x5238, 0x6709, 0x9650, 0x8d23, 0x4efb, 0x516c, 0x53f8)
const INSTITUTION_SEAT = cp(0x673a, 0x6784, 0x4e13, 0x7528)
/** 沪股通专用、深股通专用（真实源的席位名，按名字认北向）。 */
const NORTHBOUND_SH = cp(0x6caa, 0x80a1, 0x901a, 0x4e13, 0x7528)
const NORTHBOUND_SZ = cp(0x6df1, 0x80a1, 0x901a, 0x4e13, 0x7528)
/** 日涨幅偏离值达到7%的证券、日换手率达到20%的证券：东方财富龙虎榜上榜原因的原文写法，模拟源跟真实源一样给中文。 */
const REASON_RISE = cp(
  0x65e5,
  0x6da8,
  0x5e45,
  0x504f,
  0x79bb,
  0x503c,
  0x8fbe,
  0x5230,
  0x37,
  0x25,
  0x7684,
  0x8bc1,
  0x5238,
)
const REASON_TURNOVER = cp(0x65e5, 0x6362, 0x624b, 0x7387, 0x8fbe, 0x5230, 0x32, 0x30, 0x25, 0x7684, 0x8bc1, 0x5238)

type SimSeat = { name: string; code: string; times: number | null; rise: number | null }
/**
 * 模拟的营业部：七个中文名（有一个特别长、有一个是「分公司」）、一个特别长的英文名（压窄格子用），外加一家跟「北京分公司」简称重名的。
 * times、rise 是近三月买入上榜次数与上榜后 3 天上涨概率；最后一个两项都没有（真实源也会缺），界面写「—」。
 */
const BRANCHES: readonly SimSeat[] = [
  {
    name: MOCK + cp(0x676d, 0x5dde, 0x6587, 0x4e00, 0x897f, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90001',
    times: 86,
    rise: 45.35,
  },
  {
    name: MOCK_LLC + cp(0x4e0a, 0x6d77, 0x6ea7, 0x9633, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90002',
    times: 231,
    rise: 52.1,
  },
  {
    name:
      MOCK +
      cp(
        0x6df1,
        0x5733,
        0x76ca,
        0x7530,
        0x8def,
        0x8363,
        0x8d85,
        0x5546,
        0x52a1,
        0x4e2d,
        0x5fc3,
        0x8bc1,
        0x5238,
        0x8425,
        0x4e1a,
        0x90e8,
      ),
    code: '90003',
    times: 12,
    rise: 58.33,
  },
  {
    name: MOCK + cp(0x5b81, 0x6ce2, 0x89e3, 0x653e, 0x5357, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90004',
    times: 5,
    rise: 20,
  },
  {
    name: MOCK + cp(0x62c9, 0x8428, 0x56e2, 0x7ed3, 0x8def, 0x7b2c, 0x4e8c, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90005',
    times: 1489,
    rise: 39.8,
  },
  {
    name: MOCK + cp(0x6210, 0x90fd, 0x5317, 0x4e00, 0x73af, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90006',
    times: 0,
    rise: 0,
  },
  { name: MOCK + cp(0x5317, 0x4eac, 0x5206, 0x516c, 0x53f8), code: '90007', times: 44, rise: 61.36 },
  {
    name: 'Sim Securities Co., Ltd. Exceptionally Long Avenue No. 1888 Tower B Securities Office',
    code: '90008',
    times: null,
    rise: null,
  },
  // 跟上面「北京分公司」同一个简称的另一家券商（#2663 Codex P2）：简称重名时药丸要分得开、各取各的代码。
  {
    name: cp(
      0x6a21,
      0x62df,
      0x4e8c,
      0x8bc1,
      0x5238,
      0x6709,
      0x9650,
      0x8d23,
      0x4efb,
      0x516c,
      0x53f8,
      0x5317,
      0x4eac,
      0x5206,
      0x516c,
      0x53f8,
    ),
    code: '90009',
    times: 3,
    rise: 33.33,
  },
]
const INSTITUTION: SimSeat = { name: INSTITUTION_SEAT, code: '0', times: 1731, rise: 38.53 }

/** 一只模拟上榜票：代码、上榜原因、日榜净买入、涨跌幅，买入前五与卖出前五（席位、金额，按金额从大到小）。 */
type SimListing = {
  code: string
  reasons: readonly string[]
  net: number
  change: number
  buy: readonly (readonly [SimSeat | 'north', number])[]
  sell: readonly (readonly [SimSeat | 'north', number])[]
}
const [B1, B2, B3, B4, B5, B6, B7, B8, B9] = BRANCHES as [
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
]
/**
 * 六只上榜票（模拟 A 股的六个品种都上）：第一只两条上榜原因、有两家机构；B1 在四只票上出现（Top5 一排要出「+N」）；
 * 第四只日榜净买入是 0；ST 那只净卖；B2 在第一只又在买入榜又在卖出榜（同一行数，派生表要去重）。
 */
const LISTINGS: readonly SimListing[] = [
  {
    code: '605990',
    reasons: [REASON_RISE, REASON_TURNOVER],
    net: 8e7,
    change: 10,
    buy: [
      [INSTITUTION, 6.2e7],
      [B1, 4.8e7],
      [B2, 4e7],
      [INSTITUTION, 2.1e7],
      ['north', 1.5e7],
    ],
    sell: [
      [B5, 5.5e7],
      [B2, 4e7],
      [B6, 1.2e7],
      [B8, 9e6],
      [B7, 4e6],
    ],
  },
  {
    code: '689990',
    reasons: [REASON_RISE],
    net: -1.5e8,
    change: -9.8,
    buy: [
      [B3, 3e7],
      [B1, 2.2e7],
      [B4, 1e7],
      [B7, 6e6],
      [B5, 2e6],
    ],
    sell: [
      [INSTITUTION, 1.1e8],
      ['north', 6.8e7],
      [B2, 2.6e7],
      [B6, 1e7],
      [B8, 5e6],
    ],
  },
  {
    code: '004998',
    reasons: [REASON_RISE],
    net: 2.3e8,
    change: 10.02,
    buy: [
      [B2, 1.2e8],
      [B1, 8.1e7],
      [INSTITUTION, 5e7],
      [B3, 3e7],
      [B6, 1.1e7],
    ],
    sell: [
      [B5, 3.3e7],
      ['north', 1.9e7],
      [B4, 8e6],
      [B7, 1e6],
      [B8, 0],
    ],
  },
  {
    code: '309790',
    reasons: [REASON_TURNOVER],
    net: 0,
    change: 19.99,
    buy: [
      [B5, 2.5e7],
      [B1, 1.8e7],
      [B6, 1.2e7],
      [B4, 7e6],
      [B8, 3e6],
    ],
    sell: [
      [B3, 2.6e7],
      [B2, 2e7],
      [INSTITUTION, 1.4e7],
      [B7, 5e6],
      ['north', 2e6],
    ],
  },
  {
    code: '004997',
    reasons: [REASON_RISE],
    net: -3e7,
    change: -5,
    buy: [
      [B4, 9e6],
      [B7, 5e6],
      [B6, 3e6],
      [B5, 1e6],
      [B8, 5e5],
    ],
    sell: [
      [B1, 2.6e7],
      [B3, 1.1e7],
      [B2, 6e6],
      [B5, 3e6],
      [B6, 2e6],
    ],
  },
  {
    code: '920999',
    reasons: [REASON_RISE],
    net: 1.2e7,
    change: 29.95,
    buy: [
      [B7, 1.4e7],
      [B6, 6e6],
      [B8, 3e6],
      [B4, 2e6],
      [B3, 1e6],
    ],
    sell: [
      [B5, 7e6],
      [B1, 4e6],
      [B2, 2e6],
      [B3, 1e6],
      [B9, 5e5],
    ],
  },
]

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
