// SPDX-License-Identifier: AGPL-3.0-only
import { zonedWallToTime, type Bar } from '@katanaview/chart'
import {
  buildDailyNav,
  fifoRounds,
  formatMoneyAmount,
  formatSignedMoney,
  roundStats,
  type DayClose,
  type FillIn,
  type NavSeries,
  type Round,
  type RoundStats,
  type SpecIn,
  type Trade,
  dec,
  type Dec,
} from '@katanaview/ledger'
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import { msg } from '@lingui/core/macro'
import { formatDate } from '../../time/format'
import type { EquityCurveInputPoint } from '@katana-ui/react/quant'
import type { SortSpec } from '../kit/data-table-model'

// 回放交易概览的「净值对基准」与「回合」（#2710，TSP P09 / P10）：日 K → 交易日收盘（DayClose），台账成交 → 净值与回合，
// 都交给 @katanaview/ledger 的纯函数（daily-nav.ts、rounds.ts）算，这里只做行情换算、排序与文字。

const DAY_MS = 86_400_000

/**
 * 基准的选法（面板设置 benchmark）。auto：A 股品种对沪深 300，别的对本品种持有不动（加密货币没有公认的指数，模拟行情里也只有品种本身）；
 * self：本品种持有不动（回放起点买入、一直拿着的收益）；none：不对比；其余是 A 股指数代码。
 * 指数代码照 A 股通道的写法（代码.交易所，src/analysis/ashare-tools.ts 的 000001.XSHG）。
 */
export const BENCHMARKS = [
  ['auto', msg`自动`],
  ['000300.XSHG', msg`沪深 300`],
  ['000905.XSHG', msg`中证 500`],
  ['000001.XSHG', msg`上证指数`],
  ['self', msg`本品种持有`],
  ['none', msg`不对比`],
] as const
export type BenchmarkChoice = (typeof BENCHMARKS)[number][0]
export const isBenchmark = (value: unknown): value is BenchmarkChoice => BENCHMARKS.some(([id]) => id === value)

const CSI_300 = '000300.XSHG'

/** 这个品种在 A 股交易所吗。 */
export const isAshare = (instrument: string): boolean => {
  const venue = parseSymbolRef(instrument).venue
  return venue !== null && isCnVenue(venue.id)
}

/** 选法 → 要取日 K 的基准代码；不对比是 null。 */
export function benchmarkSymbol(choice: BenchmarkChoice, instrument: string): string | null {
  if (choice === 'none') return null
  if (choice === 'self') return instrument
  if (choice === 'auto') return isAshare(instrument) ? CSI_300 : instrument
  return choice
}

const sessionEnd = (symbol: string) => {
  const rules = parseSymbolRef(symbol).venue?.rules
  const end = rules?.sessions.filter((span) => span.phase === 'continuous' || span.phase === 'close_auction').at(-1)
  return rules && end ? { zone: rules.timeZone, to: end.to } : null
}

/**
 * 日 K → 交易日收盘。有交易规则的交易所（A 股）按规则的时区写交易日，收盘时刻取最后一段连续竞价或收盘集合竞价的结束（沪深 15:00，
 * market 包 rules-cn.ts）；没有规则的（加密货币 24 小时）按 UTC 日，这根日 K 结束时（开盘 + 1 天）才算收盘。
 */
export function dayCloses(bars: readonly Bar[], symbol: string): DayClose[] {
  const end = sessionEnd(symbol)
  return bars
    .filter((bar) => Number.isFinite(bar.close) && bar.close > 0)
    .map((bar) => {
      if (!end) return { day: formatDate(bar.time, 'utc'), settleAt: bar.time + DAY_MS, close: String(bar.close) }
      const day = formatDate(bar.time, end.zone)
      const [year, month, date] = day.split('-').map(Number)
      const [hour, minute] = end.to.split(':').map(Number)
      const settleAt = zonedWallToTime({ year, month: month - 1, day: date, hour, minute }, end.zone)
      return { day, settleAt, close: String(bar.close) }
    })
}

/**
 * 收盘边界的记号：每跨过一次收盘（A 股 15:00、加密货币 UTC 零点）就变一次。取日 K 的钩子拿它当重取的键，
 * 只在可能多出一根收完的日 K 时才取，不在每一步回放都取。
 */
export function settleKey(time: number, symbol: string): string {
  const end = sessionEnd(symbol)
  if (!end) return formatDate(time, 'utc')
  const day = formatDate(time, end.zone)
  const [year, month, date] = day.split('-').map(Number)
  const [hour, minute] = end.to.split(':').map(Number)
  return `${day}${time >= zonedWallToTime({ year, month: month - 1, day: date, hour, minute }, end.zone) ? '+' : '-'}`
}

/** 回放到的这一刻所在的交易日（估算点的日子）：跟 dayCloses 同一种写法。 */
export function tradingDayOf(time: number, symbol: string): string {
  return formatDate(time, sessionEnd(symbol)?.zone ?? 'utc')
}

export type NavModelInput = {
  instrument: string
  spec: SpecIn
  fills: readonly FillIn[]
  currency: string
  cash: string | null
  start: number
  asOf: number
  closes: readonly DayClose[]
  benchmark: readonly DayClose[] | null
  /** 回放到的最新价（估算点用）；没有是 null。 */
  last: string | null
}

export function navSeries(input: NavModelInput): NavSeries {
  return buildDailyNav({
    currency: input.currency,
    initialCash: input.cash,
    start: input.start,
    asOf: input.asOf,
    instruments: [{ instrument: input.instrument, spec: input.spec, fills: input.fills, closes: input.closes }],
    benchmark: input.benchmark,
    provisional: { day: tradingDayOf(input.asOf, input.instrument), prices: { [input.instrument]: input.last } },
  })
}

export type NavCurve = {
  /** 定版点（加起点）：画实线。 */
  points: EquityCurveInputPoint[]
  /** 基准按初始资金折算的值（跟净值同一根纵轴），与 points 一一对应；不对比是 null。 */
  benchmark: (number | null)[] | null
  /** 定版点的时刻与日子（横轴刻度用）。 */
  days: { time: number; day: string }[]
  /** 未定版的当日估算点；没有是 null。 */
  provisional: { time: number; nav: number; text: string; holding: boolean } | null
}

/**
 * 曲线：起点（回放起点，初始资金）+ 每个定版日一个点；基准折成「初始资金 × (1 + 基准累计收益)」画在同一根纵轴上，读数直接可比。
 * 没设初始资金时纵轴是累计净盈亏，基准没法折算，不画。净值是 null 的那天（有持仓却没有价）断开。
 */
export function navCurve(
  series: NavSeries,
  options: { cash: string | null; start: number; currency: string; when: (time: number) => string; startTitle: string },
): NavCurve {
  const base = options.cash === null ? 0 : Number(options.cash)
  const scaled = options.cash !== null && base > 0 && series.benchmarkBase !== null
  const settled = series.points.filter((point) => point.settled)
  // 回撤用比例画、写百分比（#2716：金额写在轴上跟净值主区的刻度挤在一起，比例也跟读数行的最大回撤同一种写法）；
  // 没设初始资金时没有比例，退回金额
  const percent = options.cash !== null && base > 0
  const ddValue = (point: NavSeries['points'][number]): number | null =>
    percent ? point.drawdownRatio : point.drawdown === null ? null : point.drawdown.toNumber()
  const drawdownText = (value: number) =>
    percent
      ? `${value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(2)}%`
      : value === 0
        ? formatMoneyAmount('0', options.currency)
        : formatSignedMoney(String(value), options.currency)
  const points: EquityCurveInputPoint[] = [
    {
      time: options.start,
      equity: base,
      drawdown: 0,
      title: options.startTitle,
      equityText: formatMoneyAmount(String(base), options.currency),
      drawdownText: drawdownText(0),
    },
    ...settled.map((point) => ({
      time: point.time,
      equity: point.nav === null ? null : point.nav.toNumber(),
      drawdown: ddValue(point),
      title: `${point.day} · ${options.when(point.time)}`,
      equityText: point.nav === null ? '—' : formatMoneyAmount(point.nav.toFixed(), options.currency),
      drawdownText: ddValue(point) === null ? '—' : drawdownText(ddValue(point)!),
    })),
  ]
  const provisional = series.points.find((point) => !point.settled && point.nav !== null)
  return {
    points,
    days: settled.map((point) => ({ time: point.time, day: point.day })),
    benchmark: scaled
      ? [base, ...settled.map((point) => (point.benchReturn === null ? null : base * (1 + point.benchReturn)))]
      : null,
    provisional: provisional?.nav
      ? {
          time: provisional.time,
          nav: provisional.nav.toNumber(),
          text: formatMoneyAmount(provisional.nav.toFixed(), options.currency),
          // 手上有仓位才是「按最新价估」；空仓时估算点就是现金
          holding: !(provisional.marketValue?.isZero() ?? false) || !(provisional.unrealized?.isZero() ?? true),
        }
      : null,
  }
}

/**
 * 回合按委托算批次：一张委托被撮合拆成几笔成交时（模拟撮合按盘口一档一档吃，3 张能拆成几十笔），合成一批，价格是成交量加权均价（币本位是调和均价），
 * 手续费相加，时刻取第一笔。否则一次平仓会吃出几十个只差在小数位的回合，读不出东西。TSP 的台账一张委托只有一笔成交，口径相同。
 * 只合并连在一起的、同一张委托、同方向的成交；没有委托号的（补录、导入）各自成批。净值不用它，用逐笔成交（精确）。
 */
export function orderBatches(trades: readonly Trade[], kind: SpecIn['kind']): FillIn[] {
  // 币本位（inverse）合约的盈亏随 1 / 价格走：合批的价格要用调和均价（数量 ÷ Σ 数量 ÷ 价格），合出来的那一批盈亏才跟逐笔相加相等；
  // 其余用成交量加权均价（#2716 评审 P2 的同类量纲问题）
  const inverse = kind === 'inverse'
  const weightOf = (qty: string, price: string) => (inverse ? dec(qty).div(price) : dec(qty).times(price))
  const out: FillIn[] = []
  let last: { orderId: string; side: string; qty: Dec; cost: Dec; fill: FillIn } | null = null
  for (const trade of trades) {
    if (last && trade.orderId !== null && trade.orderId === last.orderId && trade.side === last.side) {
      last.qty = last.qty.plus(trade.qty)
      last.cost = last.cost.plus(weightOf(trade.qty, trade.price))
      last.fill = {
        ...last.fill,
        qty: last.qty.toFixed(),
        price: (inverse ? last.qty.div(last.cost) : last.cost.div(last.qty)).toFixed(),
        fees: [...last.fill.fees, ...trade.fees],
      }
      out[out.length - 1] = last.fill
      continue
    }
    const fill: FillIn = {
      id: trade.id,
      kind: trade.kind,
      side: trade.side,
      qty: trade.qty,
      price: trade.price,
      time: trade.time,
      seq: trade.seq,
      fees: trade.fees,
    }
    out.push(fill)
    last =
      trade.orderId === null
        ? null
        : {
            orderId: trade.orderId,
            side: trade.side,
            qty: dec(trade.qty),
            cost: weightOf(trade.qty, trade.price),
            fill,
          }
  }
  return out
}

/**
 * 净值图的横轴刻度：落在窗口里的定版日写「月-日」，最多 max 个，均匀抽（每个点都是一个交易日，按日写才不会挤成一串时分秒）。
 * max 取 6：图宽约 600px 时一个「11-28」约 40px，6 个之间留 60px 以上（EquityCurve 自己的默认刻度也是 5 个上下）。
 */
export function dayTicks(
  points: readonly { time: number; day?: string }[],
  start: number,
  end: number,
  max = 6,
): { time: number; label: string }[] {
  const inside = points.filter((point) => point.day && point.time >= start && point.time <= end)
  const step = Math.max(1, Math.ceil(inside.length / max))
  return inside
    .filter((_, index) => index % step === 0)
    .map((point) => ({ time: point.time, label: point.day!.slice(5) }))
}

/**
 * 回合表按宽度收列（#2716：窄格里右边的列只露半截数字）：列按 roundColumnSpecs 的次序就是优先级，从前往后放，放不下的整列收起；
 * 至少留前 min 列（平仓、方向 / 数量、净盈亏）。收起的列由表下写出来，导出另有按钮导全部列（显示方式不管数据）。
 * 用的是列配置的宽度（用户拖宽过的按拖过的算）。
 */
export function fitColumns<Spec extends { id: string; width: number }>(
  specs: readonly Spec[],
  width: number,
  min = 3,
): { shown: Spec[]; hidden: Spec[] } {
  const shown: Spec[] = []
  let used = 0
  for (const spec of specs) {
    if (shown.length >= min && used + spec.width > width) break
    shown.push(spec)
    used += spec.width
  }
  return { shown, hidden: specs.slice(shown.length) }
}

export type RoundsModel = { rounds: Round[]; stats: RoundStats; unmatched: number }

export function roundsModel(
  fills: readonly FillIn[],
  spec: SpecIn,
  instrument: string,
  dayOf: (time: number) => string,
): RoundsModel {
  const result = fifoRounds(fills, spec, instrument, dayOf)
  return { rounds: result.rounds, stats: roundStats(result.rounds), unmatched: result.unmatched.length }
}

/** 回合表的一行：回合本身，或展开后它下面的开仓批次与平仓成交两行。 */
export type RoundRow =
  | { kind: 'round'; id: string; round: Round; expanded: boolean }
  | { kind: 'open' | 'close'; id: string; round: Round }

export const ROUND_SORT = 'rdClose:desc'

const sortValue = (round: Round, id: string): number => {
  switch (id) {
    case 'rdOpen':
      return round.openTime
    case 'rdClose':
      return round.closeTime
    case 'rdQty':
      return round.qty.toNumber()
    case 'rdOpenPx':
      return round.openPrice.toNumber()
    case 'rdClosePx':
      return round.closePrice.toNumber()
    case 'rdFee':
      return round.openFee.plus(round.closeFee).toNumber()
    case 'rdNet':
      return round.net.toNumber()
    case 'rdRatio':
      return round.netRatio ?? Number.NEGATIVE_INFINITY
    case 'rdDays':
      return round.holdDays
    default:
      return round.closeTime
  }
}

/** 排序只排回合这一层，展开的两行跟在自己的回合下面（同仓位簿的分组）。同值按平仓时间、id 定序，排序稳定。 */
export function roundRows(rounds: readonly Round[], sort: SortSpec | null, open: ReadonlySet<string>): RoundRow[] {
  const { id, desc } = sort ?? { id: 'rdClose', desc: true }
  const sorted = [...rounds].sort((a, b) => {
    const diff = sortValue(a, id) - sortValue(b, id)
    if (diff !== 0) return desc ? -diff : diff
    return a.closeTime - b.closeTime || (a.id < b.id ? -1 : 1)
  })
  return sorted.flatMap((round): RoundRow[] => {
    const expanded = open.has(round.id)
    const head: RoundRow = { kind: 'round', id: round.id, round, expanded }
    return expanded
      ? [head, { kind: 'open', id: `${round.id}:open`, round }, { kind: 'close', id: `${round.id}:close`, round }]
      : [head]
  })
}
