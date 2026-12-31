// SPDX-License-Identifier: AGPL-3.0-only
import { zonedWallToTime, type Bar } from '@katanaview/chart'
import {
  buildDailyNav,
  withProvisional,
  fifoRounds,
  NAV_YEAR_DAYS,
  roundExcursion,
  formatMoneyAmount,
  formatSignedMoney,
  roundStats,
  type Batch,
  type DayClose,
  type FillIn,
  type NavFill,
  type NavInstrument,
  navPeriod,
  type NavInput,
  type NavPoint,
  type NavSeries,
  type Round,
  type RoundExcursion,
  type RoundStats,
  type SpecIn,
  type Trade,
  dec,
  type Dec,
} from '@katanaview/ledger'
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import { msg } from '@lingui/core/macro'
import { settledAt } from '../../analysis/brief/judge'
import { formatDate } from '../../time/format'
import type { EquityCurveInputPoint, EquityCurveProps } from '@katana-ui/react/quant'
import type { SortSpec } from '../kit/table/data-table-model'

// 「净值对基准」与「回合」（#2710、#2728，TSP P09 / P10）：日 K → 交易日收盘（DayClose），台账成交 → 净值与回合，
// 都交给 @katanaview/ledger 的纯函数（daily-nav.ts、rounds.ts）算，这里只做行情换算、排序与文字。
// 回放交易的概览与交易日志的「净值」页（模拟盘账户）共用，所以放在台账类面板共用的 ledger-tables。

const DAY_MS = 86_400_000

/**
 * 基准的选法（面板设置 benchmark）。auto：A 股品种对沪深 300，别的对 BTC（#2728 实现决定：加密默认 BTC，币安 BTCUSDT 现货）；
 * self：本品种持有不动（起点买入、一直拿着的收益；多品种的账户取成交最多的那个品种）；none：不对比；其余是指数或品种代码。
 * 指数代码照 A 股通道的写法（代码.交易所，src/analysis/ashare-tools.ts 的 000001.XSHG）。
 */
export const BENCHMARKS = [
  ['auto', msg`自动`],
  ['000300.XSHG', msg`沪深 300`],
  ['000905.XSHG', msg`中证 500`],
  ['000001.XSHG', msg`上证指数`],
  ['BTCUSDT.BINANCE', msg`BTC`],
  ['self', msg`本品种持有`],
  ['none', msg`不对比`],
] as const
export type BenchmarkChoice = (typeof BENCHMARKS)[number][0]
export const isBenchmark = (value: unknown): value is BenchmarkChoice => BENCHMARKS.some(([id]) => id === value)

const CSI_300 = '000300.XSHG'
const BTC = 'BTCUSDT.BINANCE'

/** 这个品种在 A 股交易所吗。 */
export const isAshare = (instrument: string): boolean => {
  const venue = parseSymbolRef(instrument).venue
  return venue !== null && isCnVenue(venue.id)
}

/** 选法 → 要取日 K 的基准代码；不对比是 null。 */
export function benchmarkSymbol(choice: BenchmarkChoice, instrument: string): string | null {
  if (choice === 'none') return null
  if (choice === 'self') return instrument
  if (choice === 'auto') return isAshare(instrument) ? CSI_300 : BTC
  return choice
}

/** 带正负号的百分数，负号用「−」（U+2212，同金额列 formatSignedMoney 的写法），零不带号；没有写「—」。 */
export const signedPercent = (ratio: number | null, digits = 2): string =>
  ratio === null ? '—' : `${ratio > 0 ? '+' : ratio < 0 ? '−' : ''}${(Math.abs(ratio) * 100).toFixed(digits)}%`

/** 年化按一年几个交易日折算：A 股 242、别的（加密 24 小时）365（ledger 的 NAV_YEAR_DAYS，依据写在那里）。 */
export const yearDaysOf = (instrument: string): number =>
  isAshare(instrument) ? NAV_YEAR_DAYS.ashare : NAV_YEAR_DAYS.crypto

const sessionEnd = (symbol: string) => {
  const rules = parseSymbolRef(symbol).venue?.rules
  const end = rules?.sessions.filter((span) => span.phase === 'continuous' || span.phase === 'close_auction').at(-1)
  return rules && end ? { zone: rules.timeZone, to: end.to } : null
}

/** 一根日 K 换成的交易日收盘，带高低价与这根的起止（回合内最大浮亏用）。 */
export type DayBar = DayClose & { open: number; end: number; high: string; low: string; volume?: number }

/** 一天的定版时刻：A 股北京时间 15:05（同晨报复盘的 settledAt，#447「收盘 15:00，留 5 分钟给上游落定」，#2728 实现决定）。 */
function settleOf(day: string, symbol: string, end: NonNullable<ReturnType<typeof sessionEnd>>): number {
  if (isAshare(symbol)) return settledAt(day)
  const [year, month, date] = day.split('-').map(Number)
  const [hour, minute] = end.to.split(':').map(Number)
  return zonedWallToTime({ year, month: month - 1, day: date, hour, minute }, end.zone)
}

/**
 * 日 K → 交易日收盘。有交易规则的交易所按规则的时区写交易日；A 股在北京时间 15:05 定版（settleOf），别的有规则的取最后一段连续竞价
 * 或收盘集合竞价的结束（market 包的 rules）；没有规则的（加密货币 24 小时）按 UTC 日，这根日 K 结束时（开盘 + 1 天，即 UTC 零点）才算收盘。
 */
export function dayCloses(bars: readonly Bar[], symbol: string, includeVolume = false): DayBar[] {
  const end = sessionEnd(symbol)
  return bars
    .filter((bar) => Number.isFinite(bar.close) && bar.close > 0)
    .map((bar) => {
      const price = {
        open: bar.time,
        end: bar.time + DAY_MS,
        high: String(bar.high),
        low: String(bar.low),
        ...(includeVolume ? { volume: bar.volume } : {}),
      }
      if (!end)
        return { day: formatDate(bar.time, 'utc'), settleAt: bar.time + DAY_MS, close: String(bar.close), ...price }
      const day = formatDate(bar.time, end.zone)
      return { day, settleAt: settleOf(day, symbol, end), close: String(bar.close), ...price }
    })
}

/**
 * 收盘边界的记号：每跨过一次收盘（A 股 15:05、加密货币 UTC 零点）就变一次。取日 K 的钩子拿它当重取的键，
 * 只在可能多出一根收完的日 K 时才取，不在每一步回放都取。
 */
export function settleKey(time: number, symbol: string): string {
  const end = sessionEnd(symbol)
  if (!end) return formatDate(time, 'utc')
  const day = formatDate(time, end.zone)
  return `${day}${time >= settleOf(day, symbol, end) ? '+' : '-'}`
}

/** 回放到的这一刻所在的交易日（估算点的日子）：跟 dayCloses 同一种写法。 */
export function tradingDayOf(time: number, symbol: string): string {
  return formatDate(time, sessionEnd(symbol)?.zone ?? 'utc')
}

/** 台账成交 → 净值成交；recorded 时带批次的时刻当记账时刻（批次找不到就当成当场记的）。 */
export function navFills(
  trades: readonly Trade[],
  batches: ReadonlyMap<string, Pick<Batch, 'time'>>,
  recorded: boolean,
) {
  return trades.map((trade): NavFill => {
    const fill: NavFill = {
      id: trade.id,
      kind: trade.kind,
      side: trade.side,
      qty: trade.qty,
      price: trade.price,
      time: trade.time,
      seq: trade.seq,
      fees: trade.fees,
    }
    const at = batches.get(trade.batchId)?.time
    return recorded && at !== undefined ? { ...fill, recordedAt: at } : fill
  })
}

export type NavModelInstrument = Pick<NavInstrument, 'costMethod' | 'leg'> & {
  instrument: string
  spec: SpecIn
  /** 带记账时刻的成交（模拟盘：批次时刻）；回放不带，定版值等于现值。 */
  fills: readonly NavFill[]
  closes: readonly DayClose[]
  /** 最新价（估算点用）；没有是 null。 */
  last: string | null
}

export type NavModelInput = {
  instruments: readonly NavModelInstrument[]
  currency: string
  cash: string | null
  start: number
  asOf: number
  benchmark: readonly DayClose[] | null
  /** 估算点的交易日（asOf 所在的那天，按定版的时区写）。 */
  day: string
  yearDays: number
}

const navInput = (input: NavModelInput): NavInput => ({
  currency: input.currency,
  initialCash: input.cash,
  start: input.start,
  asOf: input.asOf,
  yearDays: input.yearDays,
  instruments: input.instruments.map(({ last: _last, ...item }) => item),
  benchmark: input.benchmark,
  provisional: {
    day: input.day,
    prices: Object.fromEntries(input.instruments.map((item) => [item.instrument, item.last])),
  },
})

/** 整条：定版点加当日估算点。 */
export const navSeries = (input: NavModelInput): NavSeries => buildDailyNav(navInput(input))

/**
 * 分两步算（界面用）：定版的部分只在跨过收盘或成交变了时重算（navSettled，重：每个定版日配对一次），最新价每跳一次只补估算点
 * （navWithLast，轻：一个品种配对一次）。两步的结果跟 navSeries 一样（nav-view.test.ts 对拍）。
 */
export const navSettled = (input: NavModelInput): NavSeries => buildDailyNav({ ...navInput(input), provisional: null })
export const navWithLast = (series: NavSeries, input: NavModelInput): NavSeries =>
  withProvisional(series, navInput(input))

/** 图上选中的一段（点的下标，左闭右开；0 是账户起点）的盈亏与期末仓位。 */
export const navPeriodOf = (series: NavSeries, input: NavModelInput, [from, to]: readonly [number, number]) =>
  navPeriod(series, navInput(input), from, to - 1)

/**
 * 记住的窗口换到现在的点数：右端原来贴着最新点的，来了新的定版日跟着走（宽度不变，跟图件自己的窗口同一条规则）；
 * 没选过、或者拉满了，是全部。
 */
export function navWindow(picked: { window: readonly [number, number]; total: number } | null, total: number) {
  if (!picked) return { window: [0, total] as const, whole: true }
  const { window } = picked
  const shift = window[1] >= picked.total ? Math.max(0, total - picked.total) : 0
  const whole = window[0] === 0 && window[1] >= picked.total
  return whole
    ? { window: [0, total] as const, whole }
    : { window: [window[0] + shift, Math.min(total, window[1] + shift)] as const, whole }
}

/** 净值这一块要的状态：日收盘取到了没有（品种的、基准的）、算出来的序列。回放与模拟盘各有一个钩子产出它。 */
export type NavState = {
  asOf: number
  choice: BenchmarkChoice
  benchSymbol: string | null
  /** 「本品种持有」那一个品种（基准就是它自己时，不另取日 K）。 */
  self: string | null
  closes: DayClosesStatus
  bench: DayClosesStatus
  series: NavSeries | null
  /** 年化按一年几个交易日折算。 */
  yearDays: number
}

/** 日收盘取的状况（不带数据）：没有品种、还在取 / 取不到（原因）、取到了。 */
export type DayClosesStatus =
  | { state: 'none' }
  | { state: 'pending'; reason: 'loading' | 'offline' | 'unknown' | 'failed'; message?: string }
  | { state: 'ready' }

export type NavCurve = {
  /** 定版点（加起点）：画实线。 */
  points: EquityCurveInputPoint[]
  /** 基准按初始资金折算的值（跟净值同一根纵轴），与 points 一一对应；不对比是 null。 */
  benchmark: (number | null)[] | null
  /** 定版点的时刻与日子（横轴刻度用）。 */
  days: { time: number; day: string }[]
  /** 未定版的当日估算点；没有是 null。 */
  provisional: {
    time: number
    nav: number
    text: string
    holding: boolean
    /**
     * 跟上一个定版点比（#3044，P12「估与定版的差」）：哪天定版、定版值、估算减定版（带号的金额与比例）。没有定版点是 null。
     */
    versus: { day: string; text: string; diff: string; ratio: number | null } | null
  } | null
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
          versus: versusOf(provisional.nav, settled.at(-1), options.currency),
        }
      : null,
  }
}

/** 估算点跟上一个定版点的差（#3044）：金额带号（「+1,234.00」「−56.00」），比例按定版值算。 */
function versusOf(nav: Dec, last: NavPoint | undefined, currency: string) {
  if (!last?.nav) return null
  const diff = nav.minus(last.nav)
  const sign = diff.gt(0) ? '+' : diff.lt(0) ? '−' : ''
  return {
    day: last.day,
    text: formatMoneyAmount(last.nav.toFixed(), currency),
    diff: `${sign}${formatMoneyAmount(diff.abs().toFixed(), currency)}`,
    ratio: last.nav.isZero() ? null : diff.div(last.nav).toNumber(),
  }
}

type CurveAnnotations = NonNullable<EquityCurveProps['annotations']>
export type NavEvent = CurveAnnotations['events'][number]

/**
 * 净值图下面的标注轨（KatanaUI EquityCurve 的 annotations，轨在回撤区与横轴之间，时段画胶囊、时刻画圆点）：
 * - hold：回合表里点中的那个回合，从开仓到平仓一个胶囊（「点一行在图上框出持仓区间」，#2728）；
 * - drawdown：最大回撤区间，峰到谷一个胶囊（峰是起点时从起点算），回到峰值了再接一段到回到的那天；
 * - correction：有冲正的定版日一个圆点（定版只追加，冲正是后来补的，#2728）。
 * 文字由调用方给（含语言）。
 */
export function navEvents(
  series: NavSeries,
  options: {
    start: number
    selected: Round | null
    holdText: (round: Round) => string
    drawdownText: string
    recoverText: string
    correctionText: (point: NavSeries['points'][number]) => string
  },
): NavEvent[] {
  const events: NavEvent[] = []
  const { selected } = options
  if (selected && selected.closeTime > selected.openTime)
    events.push({
      key: `hold:${selected.id}`,
      track: 'hold',
      time: selected.openTime,
      end: selected.closeTime,
      label: options.holdText(selected),
      // 跟净值线同色（series-1）：不用涨跌色，A 股红涨与国际绿涨两套配色里意思会反过来，盈亏写在文字里
      category: 0,
    })
  const range = series.summary.maxDrawdownRange
  if (range) {
    const from = range.peak?.time ?? options.start
    if (range.trough.time > from)
      events.push({
        key: 'drawdown',
        track: 'drawdown',
        time: from,
        end: range.trough.time,
        label: options.drawdownText,
        tone: 'warn',
      })
    if (range.recovered && range.recovered.time > range.trough.time)
      events.push({
        key: 'recover',
        track: 'drawdown',
        time: range.trough.time,
        end: range.recovered.time,
        label: options.recoverText,
        tone: 'neutral',
      })
  }
  for (const point of series.points)
    if (point.settled && point.corrections.length > 0)
      events.push({
        key: `correction:${point.day}`,
        track: 'correction',
        time: point.time,
        label: options.correctionText(point),
        tone: 'neutral',
      })
  return events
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

/** 跨币种也能加的汇总（个数与比例，没有量纲）。 */
export type RoundCounts = Pick<
  RoundStats,
  'rounds' | 'wins' | 'losses' | 'breakeven' | 'winRate' | 'maxLossStreak' | 'avgHoldDays'
>

export type RoundsModel = {
  rounds: Round[]
  /** 回合数、胜率、连亏、平均持有：全部回合一起算（不分币种）。 */
  counts: RoundCounts
  /**
   * 金额类的汇总（盈亏比、期望、净盈亏）按盈亏币种分开算，不相加、不换算（#2732 评审：U 本位的 USDT 与币本位的 BTC 不能加在一起）。
   * 按币种排；只有一种币种时只有一组。
   */
  byCurrency: { currency: string; stats: RoundStats }[]
  unmatched: number
  /** 回合内最大浮亏（按日 K 的高低价，偏宽）；没有行情是 null，行情还没到时整张表是空的 Map。 */
  excursions: ReadonlyMap<string, RoundExcursion | null>
}

export type RoundsInput = {
  instrument: string
  spec: SpecIn
  fills: readonly FillIn[]
  dayOf: (time: number) => string
  /** 这个品种的日 K（算回合内最大浮亏）；还没取到是 null。 */
  bars: readonly DayBar[] | null
}

/** 一个账户的回合：每个品种各自按 FIFO 配，合在一起汇总（同一账户币种）。 */
export function roundsModel(inputs: readonly RoundsInput[]): RoundsModel {
  const rounds: Round[] = []
  const excursions = new Map<string, RoundExcursion | null>()
  let unmatched = 0
  for (const input of inputs) {
    const result = fifoRounds(input.fills, input.spec, input.instrument, input.dayOf)
    unmatched += result.unmatched.length
    const points = input.bars?.map((bar) => ({ time: bar.open, endTime: bar.end, high: bar.high, low: bar.low }))
    for (const round of result.rounds) {
      // 多品种的账户里回合 id 只在品种内唯一：前面加品种
      const keyed = inputs.length > 1 ? { ...round, id: `${input.instrument}|${round.id}` } : round
      rounds.push(keyed)
      if (points) excursions.set(keyed.id, roundExcursion(round, input.spec, points))
    }
  }
  const all = roundStats(rounds)
  const currencies = [...new Set(rounds.map((round) => round.currency))].sort()
  return {
    rounds,
    counts: {
      rounds: all.rounds,
      wins: all.wins,
      losses: all.losses,
      breakeven: all.breakeven,
      winRate: all.winRate,
      maxLossStreak: all.maxLossStreak,
      avgHoldDays: all.avgHoldDays,
    },
    byCurrency: currencies.map((currency) => ({
      currency,
      stats: roundStats(rounds.filter((round) => round.currency === currency)),
    })),
    unmatched,
    excursions,
  }
}

/** 回合表的一行：回合本身，或展开后它下面的开仓批次与平仓成交两行。 */
export type RoundRow =
  | { kind: 'round'; id: string; round: Round; expanded: boolean }
  | { kind: 'open' | 'close'; id: string; round: Round }

export const ROUND_SORT = 'rdClose:desc'

const sortValue = (round: Round, id: string, excursions: RoundsModel['excursions']): number => {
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
    case 'rdMae':
      // 没有行情的排在最后（正序与倒序都是）：用 NaN 由比较函数单独处理
      return excursions.get(round.id)?.mae.toNumber() ?? Number.NaN
    default:
      return round.closeTime
  }
}

/** 排序只排回合这一层，展开的两行跟在自己的回合下面（同仓位簿的分组）。同值按平仓时间、id 定序，排序稳定。 */
export function roundRows(
  rounds: readonly Round[],
  sort: SortSpec | null,
  open: ReadonlySet<string>,
  excursions: RoundsModel['excursions'] = new Map(),
): RoundRow[] {
  const { id, desc } = sort ?? { id: 'rdClose', desc: true }
  const sorted = [...rounds].sort((a, b) => {
    if (id === 'rdSym' && a.instrument !== b.instrument) return (a.instrument < b.instrument ? -1 : 1) * (desc ? -1 : 1)
    const x = sortValue(a, id, excursions)
    const y = sortValue(b, id, excursions)
    if (Number.isNaN(x) !== Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1
    const diff = Number.isNaN(x) ? 0 : x - y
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
