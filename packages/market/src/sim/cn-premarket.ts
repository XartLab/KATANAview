// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simTradeDate } from './cn-pools'
import { isTradingDay, previousTradingDay } from '../rules'
import { CN_PREMARKET_DATASETS } from '../wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import { simAuctionExtraRows, simAuctionMissing } from './cn-auction-base'

// 模拟 A 股的盘前与场外数据（#2166）：隔夜外盘、全球指数、国内期货主连、期指持仓、公告、集合竞价。只给开发与测试，是模拟，不是真实数据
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

function announcements(now: number, kind: string): DatasetRow[] {
  // 第四项标「增减持」：真实源按标题里的增持、减持字样筛，模拟直接给标记。
  // 标题是中文（真实源的标题是中文，「今日重要提醒」按标题关键字归类，英文标题归不进去），每一类重要提醒至少一条，另有两条归不进任何一类的（回购、股东大会）。
  /* oxlint-disable katana-i18n/no-cjk-literal -- 公告标题是披露数据（真实源给中文原题，模拟源同样写中文），不是界面文案 */
  const rows: [string, string, string, number, boolean][] = [
    ['605990.XSHG', 'Sim main board', '【模拟】关于股东减持计划的公告', 20, true],
    ['004998.XSHE', 'Sim Shenzhen board', '【模拟】关于回购股份进展的公告', 45, false],
    ['689990.XSHG', 'Sim STAR board', '【模拟】关于控股股东增持计划的公告', 90, true],
    ['605990.XSHG', 'Sim main board', '【模拟】关于召开年度股东大会的通知', 240, false],
    ['004998.XSHE', 'Sim Shenzhen board', '【模拟】关于股票交易异常波动的公告', 30, false],
    ['689990.XSHG', 'Sim STAR board', '【模拟】关于收到交易所问询函的公告', 60, false],
    ['605990.XSHG', 'Sim main board', '【模拟】关于筹划重大事项停牌的公告', 75, false],
    ['004998.XSHE', 'Sim Shenzhen board', '【模拟】关于股票复牌的公告', 110, false],
  ]
  /* oxlint-enable katana-i18n/no-cjk-literal */
  return (
    rows
      .filter(([, , , , holding]) => kind === 'all' || holding)
      .map(([symbol, name, title, minutesAgo], index) => ({
        id: `sim-ann-${index + 1}`,
        time: now - minutesAgo * 60_000,
        symbol,
        name,
        title,
        category: '01010503||010112',
        url: null,
      }))
      // 真实源是新的在上面；这里的行按类别写的，不按时间，所以排一遍。
      .sort((a, b) => b.time - a.time)
  )
}

/** 模拟品种目录里的沪深几只，加竞价评分要的一批（cn-auction-base.ts，#2762）。 */
function auction(date: string): DatasetRow[] {
  const listed = SIM_INSTRUMENTS.filter((item) => item.venue === 'XSHG' || item.venue === 'XSHE').map((item, index) => {
    const changePercent = [4.2, -1.3, 9.9, -6.5][index % 4]
    return {
      symbol: item.ref,
      name: item.name ?? item.code,
      board: item.board ?? null,
      price: round(item.sim.price * (1 + changePercent / 100)),
      changePercent,
      amount: (index + 2) * 25_000_000,
      volume: (index + 2) * 1_400_000,
      lateAmount: index % 2 === 0 ? (index + 2) * 9_000_000 : null,
    }
  })
  return [...listed, ...simAuctionExtraRows(date)]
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
      rows = announcements(now, kind ?? 'all')
      break
    default: {
      // cn.auction：09:25 之前的今天、不是交易日由 simTradeDate 报原因；只有 SIM_AUCTION_MISSING_DATE 那天是「没存过」（cn-auction-base.ts）。
      const date = simTradeDate(now, requested)
      simAuctionMissing(date)
      rows = auction(date)
      asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + (9 * 60 + 25) * 60_000)
    }
  }
  return { dataset, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
