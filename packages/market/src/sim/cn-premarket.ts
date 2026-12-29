// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simAnnouncements } from './cn-announcements'
import { simTradeDate } from './cn-pools'
import { classifyAnnouncement } from '../cn-announcements'
import {
  AUCTION_FIRST,
  AUCTION_LAST,
  AUCTION_NO_CANCEL,
  AUCTION_OPEN,
  AUCTION_SETTLED,
  auctionDay,
  auctionRecapRows,
  auctionRows,
  beijingClock,
  liveReturns,
  pastReturns,
  PRE_OPEN_RETURNS,
} from '../cn-auction'
import { QUEUE_LOCK, QUEUE_MINUTES, queueRows } from '../cn-auction-queue'
import type { Instrument } from '../instruments'
import { boardOf, flagsOf, isTradingDay, limitPrices, previousTradingDay, rulesFor, tradingDayOn } from '../rules'
import { CN_PREMARKET_DATASETS } from '../wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的盘前与场外数据（#2166）：隔夜外盘、全球指数、国内期货主连、期指持仓、公告、集合竞价与竞价涨停挂单。只给开发与测试，是模拟，不是真实数据
// （决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。和真实源同样的编号与字段（market wire/cn/premarket.ts）：
// 数全是写死的或由时钟算出来的，同一时刻取两次逐项相等；名字用英文（这个文件不进翻译）。
// 有一项故意没有报价时刻（TAIEX）、有一项整行是空的（Hang Seng China Enterprises 取不到），用来测界面「—」与不画 0。

const BEIJING = 8 * 3_600_000
const HOUR = 3_600_000
const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }

export const simCnPremarketSpecs = (): DatasetSpec[] =>
  CN_PREMARKET_DATASETS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  )

export const isSimCnPremarket = (dataset: string): boolean => CN_PREMARKET_DATASETS.some((item) => item.id === dataset)

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/** 一项报价：从基准价和涨跌幅算出现价与涨跌额。 */
const quote = (key: string, name: string, base: number, changePercent: number, quoteTime: number | null) => ({
  key,
  name,
  last: round(base * (1 + changePercent / 100)),
  change: round(base * (changePercent / 100)),
  changePercent,
  quoteTime,
})

function overseas(now: number): DatasetRow[] {
  const at = (hoursAgo: number) => now - hoursAgo * HOUR
  const row = (key: string, name: string, group: string, base: number, pct: number, hoursAgo: number | null) => ({
    ...quote(key, name, base, pct, hoursAgo === null ? null : at(hoursAgo)),
    group,
  })
  return [
    row('DJI', 'Sim Dow Jones', 'us', 46000, 0.65, 5),
    row('IXIC', 'Sim Nasdaq Composite', 'us', 22500, -1.2, 5),
    row('INX', 'Sim S&P 500', 'us', 6600, 0.59, 5),
    row('NQ', 'Sim Nasdaq 100 futures', 'futures', 26000, -0.58, 0.1),
    row('HSI', 'Sim Hang Seng', 'hk', 22800, 0, 1),
    row('HSTECH', 'Sim Hang Seng TECH', 'hk', 3650, -2.33, 1),
    row('NKY', 'Sim Nikkei 225', 'asia', 45000, -0.9, 0.2),
    row('KOSPI', 'Sim KOSPI', 'asia', 4900, 1.1, 0.2),
    row('VIX', 'Sim VIX', 'volatility', 22, 15.8, 4),
    row('CL', 'Sim NYMEX crude oil', 'futures', 82, 0.4, 0.1),
    row('GC', 'Sim COMEX gold', 'futures', 3600, -0.7, 0.1),
  ]
}

function globalIndices(now: number): DatasetRow[] {
  const row = (key: string, name: string, region: string, base: number, pct: number, hoursAgo: number | null) => ({
    ...quote(key, name, base, pct, hoursAgo === null ? null : now - hoursAgo * HOUR),
    region,
  })
  const empty = (key: string, name: string, region: string) => ({
    key,
    name,
    region,
    last: null,
    change: null,
    changePercent: null,
    quoteTime: null,
  })
  return [
    row('000001', 'Sim SSE Composite', 'china', 3600, 0.3, 18),
    row('HSI', 'Sim Hang Seng', 'china', 22800, 0, 1),
    empty('HSCEI', 'Sim Hang Seng China Enterprises', 'china'),
    // 没有报价时刻的指数：照实写 null，不拿取数时刻顶。
    row('TWSE', 'Sim TAIEX', 'china', 25500, -1.7, 0),
    row('NKY', 'Sim Nikkei 225', 'asia', 45000, -0.9, 0.2),
    row('KOSPI', 'Sim KOSPI', 'asia', 4900, 1.1, 0.2),
    row('DJI', 'Sim Dow Jones', 'americas', 46000, 0.65, 5),
    row('INX', 'Sim S&P 500', 'americas', 6600, 0.59, 5),
    row('FTSE', 'Sim FTSE 100', 'emea', 10450, -0.93, 8),
    row('DAX', 'Sim DAX 40', 'emea', 25500, 0.4, 8),
  ].map((item) => (item.key === 'TWSE' ? { ...item, quoteTime: null } : item))
}

function futures(now: number): DatasetRow[] {
  const row = (
    key: string,
    name: string,
    exchange: string,
    base: number,
    today: number,
    d3: number | null,
    d7: number | null,
  ) => ({
    key,
    name,
    exchange,
    last: round(base * (1 + today / 100)),
    changePercent: today,
    change3d: d3,
    change7d: d7,
    openInterest: 700_000,
    volume: 400_000,
    quoteTime: now - 60_000,
  })
  return [
    row('RB0', 'Sim rebar', 'SHFE', 3000, 1.41, 2.2, 3.1),
    row('I0', 'Sim iron ore', 'DCE', 650, -0.9, -1.4, 0.6),
    row('AU0', 'Sim gold', 'SHFE', 780, -3.9, -4.4, -2.0),
    row('SC0', 'Sim crude oil', 'INE', 580, 1.9, 0.5, -1.2),
    row('MA0', 'Sim methanol', 'CZCE', 3070, 0.8, 1.9, 4.2),
    // 日线取不到的品种：今日涨幅有，3 日、7 日是 null。
    row('LC0', 'Sim lithium carbonate', 'GFEX', 90000, -0.9, null, null),
  ]
}

function futuresOI(product: string): DatasetRow[] {
  const members = ['Sim Securities A', 'Sim Securities B', 'Sim Securities C', 'Sim Securities D', 'Sim Securities E']
  return [`${product}2611`, `${product}2612`].flatMap((contract, index) =>
    members.map((member, rank) => ({
      contract,
      rank: rank + 1,
      volumeMember: member,
      volume: (6 - rank) * 1500 * (2 - index),
      volumeChange: (rank % 2 ? -1 : 1) * 200 * (rank + 1),
      longMember: member,
      long: (6 - rank) * 1000 * (2 - index),
      longChange: (rank % 2 ? -1 : 1) * 150 * (rank + 1),
      shortMember: members[(rank + 1) % members.length],
      short: (6 - rank) * 900 * (2 - index),
      shortChange: (rank % 2 ? 1 : -1) * 120 * (rank + 1),
    })),
  )
}

/**
 * 重点资讯归并用的一小批模拟公告（8 条，时刻跟着此刻走），对应真实源的「最新 90 条」（service exchanges/ashare/cninfo.ts 的 latest）：
 * 归并的样例要短到能一条条数；「今日重要提醒」与「公告与增减持」用的整天公告在 cn-announcements.ts。
 */
export function simLatestAnnouncements(now: number): DatasetTable {
  /* oxlint-disable katana-i18n/no-cjk-literal -- 公告标题是披露数据（真实源给中文原题，模拟源同样写中文），不是界面文案 */
  const notices: [string, string, string, number][] = [
    ['605990.XSHG', 'Sim main board', '【模拟】关于股东减持计划的公告', 20],
    ['004998.XSHE', 'Sim Shenzhen board', '【模拟】关于股票交易异常波动的公告', 30],
    ['004998.XSHE', 'Sim Shenzhen board', '【模拟】关于回购股份进展的公告', 45],
    ['689990.XSHG', 'Sim STAR board', '【模拟】关于收到交易所问询函的公告', 60],
    ['605990.XSHG', 'Sim main board', '【模拟】关于筹划重大事项停牌的公告', 75],
    ['689990.XSHG', 'Sim STAR board', '【模拟】关于控股股东增持计划的公告', 90],
    ['004998.XSHE', 'Sim Shenzhen board', '【模拟】关于股票复牌的公告', 110],
    ['605990.XSHG', 'Sim main board', '【模拟】关于召开年度股东大会的通知', 240],
  ]
  /* oxlint-enable katana-i18n/no-cjk-literal */
  const rows = notices.map(([symbol, name, title, minutesAgo], index) => ({
    id: `sim-ann-${index + 1}`,
    time: now - minutesAgo * 60_000,
    symbol,
    name,
    title,
    category: '01010503||010112',
    type: classifyAnnouncement(title),
    url: null,
  }))
  return {
    dataset: 'cn.announcements',
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  }
}

/**
 * 模拟的竞价榜（#2666）：模拟 A 股品种加一批只在竞价榜里出现的模拟票，造出 09:15–09:25 的逐分钟快照，再跑真实源的同一份算法（cn-auction.ts）。
 * 造的情形：各板块都有（含北交所、ST）、竞价涨停与跌停各至少一只、平盘一只、超长简称一只；09:21 那份快照整份缺（服务那一分钟没取到），
 * 有一只票 09:16–09:17 不在快照里、一只 09:22 才进快照：走势都要断开、不插值。昨日连板 0 到 5 板都有，有板的票带题材；
 * 有一只票次日停牌（次日写「停牌」，不写 0）。竞价进行中只给已经过去的那几分钟（这一分钟的快照还没「存」）。
 * 收益对照：往日由代码与日期算一个固定的收盘与次日；当天（15:05 之前）给现价的，次日还没到。
 */
type SimAuctionStock = {
  venue: 'XSHG' | 'XSHE' | 'BJSE'
  code: string
  name: string
  /** 昨收。 */
  prev: number
  /** 09:25 的竞价涨幅（百分数）；'up'、'down' 是涨停价、跌停价。 */
  final: number | 'up' | 'down'
  /** 昨日连板数。 */
  streak: number
  /** 竞价金额（元，最后一份）。 */
  amount: number
  /** 哪几分钟（分钟数）不在快照里。 */
  missing?: readonly number[]
  /** 次日停牌。 */
  haltNext?: boolean
}

const at = (hhmm: number) => Math.floor(hhmm / 100) * 60 + (hhmm % 100)

/* oxlint-disable katana-i18n/no-cjk-literal -- 品种简称与题材是行情数据（模拟源写中文名，同模拟品种名），不是界面文案 */
const SIM_AUCTION_EXTRA: readonly SimAuctionStock[] = [
  { venue: 'XSHG', code: '605989', name: '模拟机器人', prev: 18.36, final: 'up', streak: 2, amount: 4.2e8 },
  { venue: 'XSHE', code: '004996', name: '模拟算力', prev: 9.87, final: 'up', streak: 1, amount: 2.6e8 },
  { venue: 'XSHG', code: '605988', name: '模拟低空', prev: 23.5, final: 7.32, streak: 3, amount: 3.1e8 },
  { venue: 'XSHE', code: '309789', name: '模拟光模块', prev: 112.4, final: 12.6, streak: 1, amount: 5.4e8 },
  { venue: 'XSHG', code: '689989', name: '模拟存储芯片', prev: 66.2, final: 4.85, streak: 0, amount: 1.9e8 },
  {
    venue: 'XSHE',
    code: '004995',
    name: '模拟固态电池',
    prev: 14.02,
    final: 5.6,
    streak: 5,
    amount: 6.8e8,
    haltNext: true,
  },
  {
    venue: 'XSHG',
    code: '605987',
    name: '模拟稀土',
    prev: 31.8,
    final: 3.41,
    streak: 0,
    amount: 1.2e8,
    missing: [at(916), at(917)],
  },
  { venue: 'XSHE', code: '004994', name: '模拟创新药', prev: 42.15, final: 2.2, streak: 1, amount: 9.6e7 },
  { venue: 'BJSE', code: '920998', name: '模拟北证精工', prev: 15.6, final: 9.4, streak: 0, amount: 4.1e7 },
  {
    venue: 'XSHG',
    code: '605986',
    name: '*ST模拟超长简称控股集团',
    prev: 3.21,
    final: 'down',
    streak: 0,
    amount: 1.6e7,
  },
  {
    venue: 'XSHE',
    code: '309788',
    name: '模拟消费电子',
    prev: 27.9,
    final: -2.85,
    streak: 0,
    amount: 8.8e7,
    // 09:22 才进快照（如临时停牌后复牌）：09:20 那份里没有它，「09:20 后新增」判不了，是 null。
    missing: [915, 916, 917, 918, 919, 920, 921].map(at),
  },
  { venue: 'XSHG', code: '605985', name: '模拟银行', prev: 6.12, final: 0, streak: 0, amount: 2.3e8 },
  { venue: 'XSHE', code: '004993', name: '模拟煤炭', prev: 8.44, final: -1.42, streak: 0, amount: 7.5e7 },
  { venue: 'XSHG', code: '689988', name: '模拟半导体设备', prev: 158.3, final: -4.1, streak: 2, amount: 3.6e8 },
  { venue: 'XSHE', code: '004992', name: '模拟军工', prev: 19.7, final: 1.17, streak: 4, amount: 2.9e8 },
  { venue: 'XSHG', code: '605984', name: '模拟电力', prev: 5.05, final: -0.4, streak: 0, amount: 6.1e7 },
  { venue: 'XSHE', code: '309787', name: '模拟AI应用', prev: 45.6, final: 8.9, streak: 1, amount: 4.7e8 },
  { venue: 'XSHG', code: '605983', name: '模拟黄金', prev: 12.9, final: -6.2, streak: 1, amount: 1.4e8 },
]

/** 有板的票的题材（上一个交易日的涨停原因，「+」连）：按次序轮着给。 */
const SIM_AUCTION_THEMES = [
  '机器人+减速器',
  '算力+液冷服务器',
  '低空经济+无人机',
  '固态电池+锂电',
  '军工+商业航天',
  'AI应用+多模态',
  '黄金+有色',
]
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 模拟 A 股品种自己的竞价情形：按品种表的次序轮着给。 */
const SIM_AUCTION_OWN: readonly Pick<SimAuctionStock, 'final' | 'streak' | 'amount'>[] = [
  { final: 4.2, streak: 1, amount: 5.0e7 },
  { final: -1.3, streak: 0, amount: 7.5e7 },
  { final: 9.9, streak: 0, amount: 1.0e8 },
  { final: -6.5, streak: 1, amount: 1.25e8 },
  { final: 6.0, streak: 1, amount: 3.0e7 },
  { final: 2.5, streak: 0, amount: 2.0e7 },
]

/** 一个随代码与日期变、同一天固定的数（-1 到 1）。 */
const wobble = (code: string, date: string, salt: number) => {
  let hash = salt
  for (const char of `${code}${date}`) hash = (hash * 31 + char.charCodeAt(0)) % 1_000_003
  return (hash / 1_000_003) * 2 - 1
}

const instrumentOf = (stock: SimAuctionStock): Instrument => ({
  ref: `${stock.code}.${stock.venue}`,
  code: stock.code,
  symbol: stock.code,
  venue: stock.venue,
  category: 'stocks',
  product: 'spot',
  base: stock.code,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  name: stock.name,
  ...(boardOf(stock.venue, stock.code) ? { board: boardOf(stock.venue, stock.code)! } : {}),
  ...(flagsOf(stock.name).length ? { flags: flagsOf(stock.name) } : {}),
})

function simAuctionStocks(): SimAuctionStock[] {
  // 集合竞价排行只列股票（模拟 ETF 不进）。
  const own = SIM_INSTRUMENTS.filter(
    (item) => (item.venue === 'XSHG' || item.venue === 'XSHE' || item.venue === 'BJSE') && item.kind !== 'fund',
  )
  return [
    ...own.map((item, index) => ({
      venue: item.venue as SimAuctionStock['venue'],
      code: item.code ?? item.symbol,
      name: item.name ?? item.symbol,
      prev: item.sim.price,
      ...SIM_AUCTION_OWN[index % SIM_AUCTION_OWN.length]!,
    })),
    ...SIM_AUCTION_EXTRA,
  ]
}

const settledOf = (date: string) => Date.parse(`${date}T00:00:00Z`) - BEIJING + AUCTION_SETTLED * 60_000

/** 模拟 cn.auction 的行；stocks 不给是这里自己的情形表。竞价评分补的那批票（cn-auction-base.ts）也走这一份，列才齐。 */
export function auction(date: string, now: number, stocks: SimAuctionStock[] = simAuctionStocks()): DatasetRow[] {
  const { date: today, minute: clock } = beijingClock(now)
  const minutes: number[] = []
  // 09:21 那份整份缺：服务那一分钟没取到。当天竞价进行中只给已经过去的分钟。
  for (let minute = AUCTION_FIRST; minute <= AUCTION_LAST; minute++)
    if (minute !== at(921) && (date !== today || minute < clock)) minutes.push(minute)
  const limitOf = (stock: SimAuctionStock) => {
    const instrument = instrumentOf(stock)
    const rules = rulesFor(instrument, Date.parse(`${date}T01:25:00Z`))
    return rules && rules.priceLimitPercent !== null
      ? { percent: rules.priceLimitPercent, tick: instrument.tickSize }
      : null
  }
  const finalPrice = (stock: SimAuctionStock): number => {
    if (typeof stock.final === 'number') return round(stock.prev * (1 + stock.final / 100))
    const limit = limitOf(stock)
    const prices = limit ? limitPrices({ priceLimitPercent: limit.percent }, stock.prev, limit.tick) : null
    return prices ? prices[stock.final] : stock.prev
  }
  const snapshots = minutes.map((minute) => {
    // 走势：09:15 从最终涨幅的一部分起，09:20 前上下晃（可撤单），09:20 后收向最终价；金额随时间攒起来。
    const progress = (minute - AUCTION_FIRST) / (AUCTION_LAST - AUCTION_FIRST)
    const rows = stocks
      .filter((stock) => !stock.missing?.includes(minute))
      .map((stock) => {
        const last = finalPrice(stock)
        const target = (last / stock.prev - 1) * 100
        const swing = minute < AUCTION_NO_CANCEL ? wobble(stock.code, date, minute) * 2.4 : 0
        const changePercent = minute === AUCTION_LAST ? round(target) : round(target * (0.45 + 0.55 * progress) + swing)
        const amount = Math.round(stock.amount * (0.2 + 0.8 * progress))
        const matched = Math.round(amount / last)
        return {
          symbol: `${stock.code}.${stock.venue}`,
          name: stock.name,
          board: boardOf(stock.venue, stock.code),
          last: minute === AUCTION_LAST ? last : round(stock.prev * (1 + changePercent / 100)),
          changePercent,
          amount,
          volume: matched,
          matched,
        }
      })
    return { minute, rows }
  })
  const bySymbol = new Map(stocks.map((stock) => [`${stock.code}.${stock.venue}`, stock]))
  let themeIndex = 0
  const themes = new Map<string, string>()
  for (const stock of stocks)
    if (stock.streak > 0)
      themes.set(`${stock.code}.${stock.venue}`, SIM_AUCTION_THEMES[themeIndex++ % SIM_AUCTION_THEMES.length]!)
  return auctionRows({
    snapshots,
    prevStreaks: new Map(stocks.map((stock) => [`${stock.code}.${stock.venue}`, stock.streak])),
    themes,
    // 模拟源知道昨收，照真实源「有昨收就用」的口径给上。
    limitOf: (symbol) => {
      const stock = bySymbol.get(symbol)
      const limit = stock ? limitOf(stock) : null
      return limit && stock ? { ...limit, prevClose: stock.prev } : null
    },
    returnsOf: (symbol, openPrice) => {
      const stock = bySymbol.get(symbol)!
      const open = openPrice ?? stock.prev
      const close = round(open * (1 + wobble(stock.code, date, 7) * 0.06))
      if (now < Date.parse(`${date}T00:00:00Z`) - BEIJING + AUCTION_OPEN * 60_000) return PRE_OPEN_RETURNS
      if (now < settledOf(date)) return liveReturns(close, round((close / stock.prev - 1) * 100), openPrice)
      const next = tradingDayOn(new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), 'cn')
      const nextClose = round(close * (1 + wobble(stock.code, date, 11) * 0.07))
      return pastReturns(
        { stored: true, bar: { open, close, prev: stock.prev } },
        now < settledOf(next)
          ? 'pending'
          : { stored: true, bar: stock.haltNext ? null : { open: close, close: nextClose, prev: close } },
      )
    },
  })
}

/** 竞价涨停挂单：头几只一直挂着，后面的有中途掉的、有后来才挂上的；第 5 分钟（09:20）以后没有再掉的。 */
function auctionQueue(): DatasetRow[] {
  const stocks = SIM_INSTRUMENTS.filter(
    (item) => (item.venue === 'XSHG' || item.venue === 'XSHE') && item.kind !== 'fund',
  )
  const frames = Array.from({ length: QUEUE_MINUTES }, (_, minute) => ({
    minute,
    entries: stocks.flatMap((item, index) => {
      const from = index % 5 === 3 ? 6 : 0
      const gone = index % 3 === 1 ? 2 + (index % QUEUE_LOCK) / 2 : QUEUE_MINUTES
      if (minute < from || minute >= gone) return []
      const size = (index + 1) * 4_000_000
      return [
        {
          symbol: item.ref,
          name: item.name ?? item.code,
          floatMarketCap: (index + 2) * 1_500_000_000,
          changePercent: item.board === 'main' ? 10 : 20,
          matched: size * (0.4 + minute * 0.1),
          rest: size * (index % 4 === 2 && minute > 7 ? -0.3 : 3 - minute * 0.12),
        },
      ]
    }),
  }))
  return queueRows(frames)
}

/** 取一张模拟的盘前数据集；参数不对抛 invalid_request。 */
export async function querySimCnPremarket(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = CN_PREMARKET_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const { date: requested, product, kind } = parsed.data as { date?: string; product?: string; kind?: string }
  let rows: DatasetRow[]
  let asOf = now
  switch (dataset) {
    case 'cn.overseas':
      rows = overseas(now)
      break
    case 'cn.globalIndices':
      rows = globalIndices(now)
      break
    case 'cn.futures':
      rows = futures(now)
      break
    case 'cn.futuresOI': {
      const today = new Date(now + BEIJING).toISOString().slice(0, 10)
      const date = requested ?? (isTradingDay(today, 'cn') ? today : previousTradingDay(today, 'cn'))
      if (!isTradingDay(date, 'cn'))
        throw new WireError('source_error', `${date} 不是交易日`, {
          code: 'non_trading_day',
          text: `${date} 不是交易日`,
        })
      rows = futuresOI(product ?? 'IF')
      asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * HOUR)
      break
    }
    case 'cn.announcements':
      return simAnnouncements(now, kind ?? 'all', requested)
    default: {
      // cn.auctionQueue：09:25 之前的今天、不是交易日由 simTradeDate 报原因；只有一个整日的快照，没有「没存过」的日子。
      if (dataset === 'cn.auctionQueue') {
        const date = simTradeDate(now, requested)
        rows = auctionQueue()
        asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + (9 * 60 + 25) * 60_000)
        break
      }
      // cn.auction 与 cn.auctionRecap：取哪一天同真实源（cn-auction.ts 的 auctionDay）；只有一份整日的数，没有「没存过」的日子。
      const day = auctionDay(requested, now, (date) => isTradingDay(date, 'cn'))
      // 原因的字写在 new WireError(…) 的参数里（同真实源 auction.ts 的写法）：服务说的话，不是界面文案。
      if ('reason' in day && day.reason === 'before')
        throw new WireError('source_error', `还没到 ${day.date} 的集合竞价（09:15 开始）`, {
          code: 'not_ready',
          text: `还没到 ${day.date} 的集合竞价（09:15 开始）`,
        })
      if ('reason' in day)
        throw new WireError('source_error', `${day.date} 还没到，没有这一天的竞价`, {
          code: 'not_ready',
          text: `${day.date} 还没到，没有这一天的竞价`,
        })
      const auctionRowsOfDay = auction(day.date, now)
      if (auctionRowsOfDay.length === 0)
        throw new WireError('source_error', `${day.date} 的集合竞价刚开始，第一份快照还没存好`, {
          code: 'not_ready',
          text: `${day.date} 的集合竞价刚开始，第一份快照还没存好`,
        })
      const { date: today, minute } = beijingClock(now)
      const last = day.date === today ? Math.min(minute - 1, AUCTION_LAST) : AUCTION_LAST
      // 同真实源（auction.ts 的 recap）：09:25 的结果还没有，对照算不了。
      if (dataset === 'cn.auctionRecap' && last < AUCTION_LAST)
        throw new WireError('source_error', `${day.date} 的集合竞价 09:25 才出结果，对照还算不了`, {
          code: 'not_ready',
          text: `${day.date} 的集合竞价 09:25 才出结果，对照还算不了`,
        })
      rows = dataset === 'cn.auctionRecap' ? auctionRecapRows(auctionRowsOfDay) : auctionRowsOfDay
      asOf = Date.parse(`${day.date}T00:00:00Z`) - BEIJING + last * 60_000 + 30_000
    }
  }
  return { dataset, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
