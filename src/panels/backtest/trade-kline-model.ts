// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { MessageDescriptor } from '@lingui/core'
import { limitStreaks } from '@katanaview/market/cn-limit-streak'
import type { BacktestBlock, BacktestTrade } from '../../connections/sources/research'
import type { RunConstraints } from '../kit/order/strategy-runs'

// 回测交易列表点一笔看 K 线（#2852，TSP 对齐表 B10）：一笔交易加回测跑的那段 K 线 → 弹层要画的东西（可见区间、持有区间、
// 买卖点与成交价线、MFE / MAE、A 股的 T+1 与涨跌停标注、上一笔 / 下一笔）。全是纯函数，只出普通数据，画法在 TradeKline.tsx。
// 口径参考 tick-stock-panel（TSP）@636be1b 的 frontend/src/pages/backtest/components/TradeKlineModal.tsx、
// frontend/src/pages/backtest/tradeNav.ts、frontend/src/pages/backtest/StrategyBacktest.tsx（交易明细表）与
// backend/app/backtest/price_basis.py（MIT，2026-12-23 读；首版按 @ee36b0f 于 2026-12-15 读，两版这几处口径相同。
// 只读思路与口径，代码按我们的回测结果形状重写；逐条口径写在 #2852 的评论里）：
// - 买卖点画在哪根：TSP 画在 entry_date / exit_date 那一天（成交日）；我们画在成交的那一根（entryBar / exitBar，
//   信号下一根开盘成交，执行包 strategy-sim 的 S2），不画在发信号那根。
// - 价格：两边都取成交价（含滑点），不取收盘。TSP 的成交是原始价、图是前复权，要按当天 close / raw_close 投影；
//   我们的成交就在弹层这份 K 线上撮合（图上 K 线的拷贝，复权口径跟图一样），价格同一口径，不用投影。
// - 持有区间：TSP 从买入日到卖出日一段固定的浅蓝底；我们同样从进场那根框到出场那根（没平的框到回测最后一根），底色按盈亏取涨跌色。
// - 上下文：TSP 按日期取 K 线（买入日前 45 个自然日、卖出日后 20 个自然日）；我们的 K 线就是回测跑的那一段，按根数留，
//   见下面 PAD_BEFORE / PAD_AFTER。
// - 期末没平：TSP 记成「期末」出场、只按收盘估值；我们写「未平」，盈亏按最后一根收盘计（S7），框到最后一根。
// - A 股：TSP 弹层里不标 T+1，只在交易明细表写「阻塞 N 天」（blocked_exit_days）、执行统计里写「涨停未买 / 跌停阻塞」；
//   我们在弹层里标 T+1 那几根、涨停日买入 / 跌停日卖出、持有期间被挡的卖出（下面 ashareMarks）。开盘就在涨停价上的买单
//   撤掉、不成为交易（S9），所以「涨停买不进」不会出现在某一笔上，留在报告的「成交约束」页。
// - TSP 切到首尾会循环（弱提示）；我们到头就停，给提示（不让人以为又回到了第一笔）。

/**
 * 区间之前留的根数。起步值，待定：由 TSP 买入日前 45 个自然日按一周 5 个交易日折成约 32 个交易日，取整到 30；
 * 分钟回测照根数留（TSP 没有分钟 K 的上下文口径），是否合适没量过。
 */
export const PAD_BEFORE = 30
/** 区间之后留的根数。起步值，待定：由 TSP 卖出日后 20 个自然日按 5 / 7 折成约 14 个交易日；分钟回测同上。 */
export const PAD_AFTER = 14

const BEIJING = 8 * 3_600_000
/** 交易日的日序号：北京时间的日历日（同服务 research/route.ts 的 beijingDay；周末与休市日本来没有 K 线）。 */
export const tradingDay = (time: number) => Math.floor((time + BEIJING) / 86_400_000)

/** 一笔交易在 K 线上的位置（序号是回测那段 K 线里的）。 */
export type TradeSpan = {
  /** 进场成交的那一根。 */
  entry: number
  /** 出场成交的那一根；没平的是最后一根。 */
  exit: number
  open: boolean
  /**
   * 持有几根：平了的是「进场那根到出场那根」之间隔的根数（开盘进、下一根开盘出是 1 根），同一根里进出是 0（持有不足一根）；
   * 没平的拿到最后一根收盘，算上最后一根。
   */
  bars: number
  /**
   * 跨了几个交易日（进场那天与出场那天都算）：日线上 = 根数 + 1 左右，分钟线上同一天进出是 1。
   * 周线、月线回测是 null，界面不写交易日数：一根是一周 / 一个月，开盘时刻只是那段的第一天，按每根开盘日去重数出来的是根数 + 1，
   * 不是交易日（#3028 Codex P2：02-02 周线进、02-16 周线出写成「2 根 · 3 个交易日」）。要写准得按各市场的交易日历数
   * 进出场之间的交易日，可成交时刻落在那一周 / 那一月的哪天，周线 K 线本身也不知道，所以不写，只写根数。
   */
  days: number | null
}

/** 交易落在这段 K 线的哪里；K 线不是跑这笔交易的那一段（根数对不上、时刻对不上）时是 null，不硬画。 */
export function tradeSpan(
  trade: Pick<BacktestTrade, 'entryBar' | 'entryTime' | 'exitBar' | 'exitTime' | 'open'>,
  bars: readonly Pick<Bar, 'time'>[],
  cadence: 'intraday' | 'daily' | 'coarse' | undefined,
): TradeSpan | null {
  const last = bars.length - 1
  const entry = trade.entryBar
  if (entry < 0 || entry > last || bars[entry]!.time > trade.entryTime) return null
  const open = trade.open || trade.exitBar === null
  const exit = open ? last : trade.exitBar!
  if (exit < entry || exit > last || (!open && trade.exitTime !== null && bars[exit]!.time > trade.exitTime))
    return null
  const held = open ? exit - entry + 1 : exit - entry
  if (cadence === 'coarse') return { entry, exit, open, bars: held, days: null }
  const days = new Set<number>()
  for (let index = entry; index <= exit; index += 1) days.add(tradingDay(bars[index]!.time))
  return { entry, exit, open, bars: held, days: days.size }
}

/** 弹层画哪几根（含两端）：持有区间前后各留一段，碰到头尾就停；clipped 说前面 / 后面是不是没留够（第一根进场、最后一根出场）。 */
export function tradeWindow(
  span: Pick<TradeSpan, 'entry' | 'exit'>,
  count: number,
  pad: { before: number; after: number } = { before: PAD_BEFORE, after: PAD_AFTER },
): { from: number; to: number; clipped: { before: boolean; after: boolean } } {
  const from = Math.max(0, span.entry - pad.before)
  const to = Math.min(count - 1, span.exit + pad.after)
  return { from, to, clipped: { before: span.entry - from < pad.before, after: to - span.exit < pad.after } }
}

/**
 * 最大有利 / 不利偏移（MFE / MAE），相对进场价的比例：MFE ≥ 0，MAE ≤ 0。
 * 看持仓期间经过的价：进场那根整根（成交在开盘，之后这根都在持仓里；同执行包 strategy-sim 的 S6，偏宽），中间每根的最高最低，
 * 出场那根只算出场价（开盘就出了，后面的价不在持仓里）；同一根里进出只看两个成交价。没平的拿到最后一根整根。
 * bar 是极值所在的那一根（画点用），价是那个极值。
 */
export type Excursion = {
  mfe: number
  mae: number
  mfePrice: number
  maePrice: number
  mfeBar: number
  maeBar: number
}

export function excursion(
  trade: Pick<BacktestTrade, 'side' | 'entryPrice' | 'exitPrice'>,
  span: Pick<TradeSpan, 'entry' | 'exit' | 'open'>,
  bars: readonly Pick<Bar, 'high' | 'low'>[],
): Excursion {
  const entry = trade.entryPrice
  let high = entry
  let low = entry
  let highBar = span.entry
  let lowBar = span.entry
  const seen = (price: number, bar: number, kind: 'high' | 'low') => {
    if (kind === 'high' && price > high) {
      high = price
      highBar = bar
    }
    if (kind === 'low' && price < low) {
      low = price
      lowBar = bar
    }
  }
  // 整根算的：进场那根（同一根里进出除外）到出场的前一根；没平的到最后一根。
  const through = span.open ? span.exit : span.exit - 1
  for (let index = span.entry; index <= through; index += 1) {
    seen(bars[index]!.high, index, 'high')
    seen(bars[index]!.low, index, 'low')
  }
  if (!span.open && trade.exitPrice !== null) {
    seen(trade.exitPrice, span.exit, 'high')
    seen(trade.exitPrice, span.exit, 'low')
  }
  if (!(entry > 0)) return { mfe: 0, mae: 0, mfePrice: entry, maePrice: entry, mfeBar: span.entry, maeBar: span.entry }
  return trade.side === 'long'
    ? { mfe: high / entry - 1, mae: low / entry - 1, mfePrice: high, maePrice: low, mfeBar: highBar, maeBar: lowBar }
    : { mfe: 1 - low / entry, mae: 1 - high / entry, mfePrice: low, maePrice: high, mfeBar: lowBar, maeBar: highBar }
}

/**
 * 弹层头部的 MFE / MAE 用哪一份（#2853 审阅）：
 * - 脚本策略（本机服务的 strategy-sim）按开盘撮合，用上面 excursion 按 K 线算（口径同 S6）；
 * - Pine 策略在外部引擎里撮合（可以收盘成交、盘中撮合），K 线推不出成交那一刻之后经过的价，用引擎自己给的
 *   maxRunup / maxDrawdown（金额，toBacktest 已把 drawdown 写成 ≤ 0）除以进场成本，换成跟上面同一个口径的比例。
 * 进场成本是 0 时引擎的数换不成比例，退回按 K 线算。
 */
export function excursionFor(
  origin: 'script' | 'pine',
  trade: Pick<BacktestTrade, 'side' | 'entryPrice' | 'exitPrice' | 'quantity' | 'maxRunup' | 'maxDrawdown'>,
  span: Pick<TradeSpan, 'entry' | 'exit' | 'open'>,
  bars: readonly Pick<Bar, 'high' | 'low'>[],
): Pick<Excursion, 'mfe' | 'mae'> {
  const cost = trade.entryPrice * trade.quantity
  if (origin === 'pine' && cost > 0)
    return { mfe: Math.max(0, trade.maxRunup) / cost, mae: Math.min(0, trade.maxDrawdown) / cost }
  return excursion(trade, span, bars)
}

/**
 * 交易时间写不写到钟点：只有明确是日线或更粗的回测才只写交易日；日内、或没给周期（不知道）都写到分，宁可多写钟点也不把日内的时刻截掉。
 */
export const showsClock = (cadence: 'intraday' | 'daily' | 'coarse' | undefined) =>
  cadence !== 'daily' && cadence !== 'coarse'

/** 这笔的收益率：净盈亏（已扣费用；没平的按最后一根收盘计，同 strategy-sim 的 S7）÷ 进场成本。成本是 0 时 null。 */
export const tradeReturn = (trade: Pick<BacktestTrade, 'pnl' | 'entryPrice' | 'quantity'>): number | null => {
  const cost = trade.entryPrice * trade.quantity
  return cost > 0 ? trade.pnl / cost : null
}

/**
 * A 股的标注（回测开着 A 股约束时才有）：
 * - t1：T+1 下买入当天不能卖的那几根（进场那根到当天最后一根；日线上就是进场那一根）。
 * - limitUpEntry / limitDownExit：进场那天收在涨停价、出场那天收在跌停价。判定用市场包的 limitStreaks（同连板数的口径：
 *   收盘 ≥ 涨停价 − 半个价位），前收取上一个交易日最后一根的收盘、涨跌幅按回测带的分段——都跟服务撮合（research/route.ts 的
 *   ashareBarLimits）同一口径，所以这里说的涨跌停与「成交约束」页挡的是同一个价。第一天没有前收，不判。
 * - blocked：这笔持有期间被约束挡下的卖出（跌停卖不出顺延、T+1 当天不能卖），取自回测结果的 blocks。
 */
export type AshareMarks = {
  t1: { from: number; to: number } | null
  limitUpEntry: boolean
  limitDownExit: boolean
  blocked: BacktestBlock[]
}

export function ashareMarks(
  trade: Pick<BacktestTrade, 'side'>,
  span: TradeSpan,
  bars: readonly Pick<Bar, 'time' | 'close'>[],
  constraints: RunConstraints | undefined,
  tickSize: number | undefined,
  blocks: readonly BacktestBlock[] | undefined,
): AshareMarks | null {
  if (constraints?.kind !== 'applied') return null
  let t1: AshareMarks['t1'] = null
  if (constraints.settlement === 'T+1' && trade.side === 'long') {
    const day = tradingDay(bars[span.entry]!.time)
    let to = span.entry
    while (to + 1 < bars.length && tradingDay(bars[to + 1]!.time) === day) to += 1
    t1 = { from: span.entry, to }
  }
  let limitUpEntry = false
  let limitDownExit = false
  if (tickSize !== undefined && tickSize > 0) {
    // 每个交易日一格：当天最后一根的收盘、当天适用的涨跌幅（分段的切换点落在当天第一根上，同服务）。
    const dayOf: number[] = []
    const closes: number[] = []
    const percents: (number | null)[] = []
    let percent = constraints.priceLimitPercent
    let next = 0
    const schedule = constraints.limitSchedule
    let current = Number.NaN
    for (const bar of bars) {
      while (next < schedule.length && schedule[next]!.from <= bar.time) percent = schedule[next++]!.percent
      const day = tradingDay(bar.time)
      if (day !== current) {
        current = day
        closes.push(bar.close)
        percents.push(percent)
      } else closes[closes.length - 1] = bar.close
      dayOf.push(closes.length - 1)
    }
    const streaks = limitStreaks(closes, percents, tickSize)
    limitUpEntry = trade.side === 'long' && streaks.up[dayOf[span.entry]!]! > 0
    limitDownExit = !span.open && trade.side === 'long' && streaks.down[dayOf[span.exit]!]! > 0
  }
  const blocked = (blocks ?? []).filter((block) => block.bar >= span.entry && block.bar <= span.exit)
  return { t1, limitUpEntry, limitDownExit, blocked }
}

/** 交易列表能排的列（同表头）。 */
export type TradeColumn = 'id' | 'side' | 'entry' | 'entryPrice' | 'exit' | 'exitPrice' | 'quantity' | 'pnl'
export type TradeSort = { id: TradeColumn; desc: boolean } | null

const sortKey = (trade: BacktestTrade, column: TradeColumn): number | string => {
  switch (column) {
    case 'id':
      return trade.id
    case 'side':
      return trade.side
    case 'entry':
      return trade.entryTime
    case 'entryPrice':
      return trade.entryPrice
    // 没平的排在已平的后面（正序时）：没有出场时刻当作最晚。
    case 'exit':
      return trade.open || trade.exitTime === null ? Number.POSITIVE_INFINITY : trade.exitTime
    case 'exitPrice':
      return trade.exitPrice ?? Number.POSITIVE_INFINITY
    case 'quantity':
      return trade.quantity
    case 'pnl':
      return trade.pnl
  }
}

/**
 * 交易列表现在的顺序（表格与弹层的上一笔 / 下一笔用同一份，切交易链与表格同序，同 TSP tradeNav.ts 的做法）。
 * 不排是回测的原始顺序（序号）；同值按序号排，顺序稳定。
 */
export function sortTrades(trades: readonly BacktestTrade[], sort: TradeSort): BacktestTrade[] {
  if (!sort) return [...trades]
  const sign = sort.desc ? -1 : 1
  return [...trades].sort((a, b) => {
    const left = sortKey(a, sort.id)
    const right = sortKey(b, sort.id)
    const order = left < right ? -1 : left > right ? 1 : 0
    return order !== 0 ? order * sign : a.id - b.id
  })
}

/**
 * 弹层里的上一笔 / 下一笔：order 是表格现在的顺序（交易序号），到头就是 null（不循环）。
 * 当前这笔不在表里（重跑以后没了）时 index 是 -1，前后都是 null。
 */
export function tradeNav(
  order: readonly number[],
  current: number,
): { index: number; total: number; prev: number | null; next: number | null } {
  const index = order.indexOf(current)
  return {
    index,
    total: order.length,
    prev: index > 0 ? order[index - 1]! : null,
    next: index >= 0 && index < order.length - 1 ? order[index + 1]! : null,
  }
}

/**
 * 「在图表里打开」要摆的时间：进场那根到出场那根（没平的到最后一根）的开盘时刻，
 * 交给 showRange（图自己前后留上下文，见 chart/go-to-date.ts 的 focusWindow）。
 */
export const tradeShowRange = (span: Pick<TradeSpan, 'entry' | 'exit'>, bars: readonly Pick<Bar, 'time'>[]) => ({
  from: bars[span.entry]!.time,
  to: bars[span.exit]!.time,
})

/**
 * 交易时刻怎么写：日线及更粗的回测只写交易日（北京时间的日历日，同 tradingDay；K 线的开盘时刻换到显示时区里是 08:00 这类没意义的钟点），
 * 日内回测写到分（按显示时区，由调用方给 minute）。
 */
export function tradeTimeText(time: number, intraday: boolean, minute: (time: number) => string): string {
  if (intraday) return minute(time)
  return new Date(time + BEIJING).toISOString().slice(0, 10)
}

/**
 * 出场写什么原因：出场是另一个信号触发的（反手进场）写那个信号（返回它的序号）；平的是这一笔自己的信号（strategyClose 进场信号）或全部平仓
 * （strategyCloseAll，exitSignal 为 null）时没有另外的名字，返回 null，界面不写括号。没平的也是 null。
 */
export function exitSignalIndex(trade: Pick<BacktestTrade, 'signal' | 'exitSignal' | 'open'>): number | null {
  if (trade.open || trade.exitSignal === null || trade.exitSignal === trade.signal) return null
  return trade.exitSignal
}

/**
 * 进出场括号里的信号怎么写（#3028 评审：中文界面里原样写着 Limit-up）。信号名有两种来源，分开处理：
 * - 内置示例（脚本没改过）：strategy.signals 是我们起的固定英文标识（如打板示例的 Limit-up），
 *   译名由图表那边按示例给（StrategyRun.signalMessages），按界面语言写；
 * - 用户脚本、Pine 策略：作者在 strategy.signals / strategy.entry 里起的名字，是用户内容，原样写，界面再标明这是信号名。
 * 序号在名单外、或名字是空的：写序号。
 */
export type SignalLabel =
  | { kind: 'builtin'; message: MessageDescriptor }
  | { kind: 'named'; name: string }
  | { kind: 'numbered'; index: number }

export function signalLabel(
  index: number,
  signals: readonly string[],
  messages?: readonly MessageDescriptor[],
): SignalLabel {
  const message = messages?.[index]
  if (message) return { kind: 'builtin', message }
  const name = signals[index]
  return name ? { kind: 'named', name } : { kind: 'numbered', index }
}
