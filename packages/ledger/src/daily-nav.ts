// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO, type Dec } from './num.ts'
import { pairFills, pnlCurrency, unrealizedPnl, type FillIn, type SpecIn } from './pairing.ts'
import type { Money } from './types.ts'

// 每日定版净值对基准（#2710，对齐 TSP P09）。纯函数，不碰行情接口：收盘价由调用方按交易日给。
// 口径照 tick-stock-panel（MIT，shy3130/tick-stock-panel@51f0929）backend/app/strategy/paper.py 的 settle_day / daily_nav：
// 每个交易日收盘后定版一个点，净值 = 现金 + 持仓 × 当日收盘价；同时记下基准（A 股默认沪深 300）当日收盘。只参考口径，没有抄代码。
//
// 算法：净值 = 初始资金 + 已实现盈亏 − 手续费 + 浮动盈亏，已实现与浮动都用 pairing.ts 的同一套配对（pairFills / unrealizedPnl）。
// 线性品种（现货、U 本位合约）上它跟「现金 + 数量 × 收盘」逐分相等（daily-nav.test.ts 的性质测试对拍），而且对币本位合约、
// 均价法账户也对，不用另写一套现金流水。
//
// 跟 TSP 不同的地方（有意的）：
// - 停牌（当日没有收盘价）用最近一个收盘价，并把品种列进 stale；TSP 的 daily_nav 缺行情时按持仓成本计。从来没有过收盘价的持仓不估：
//   这一天净值是 null（missing），图上断开，不拿成本价冒充（不画假数据）。
// - 基准起点对齐账户起点：用起点之前最后一个基准收盘（前一交易日），没有才退到第一个定版日并标 baseFromFirst；
//   TSP 前端把两条线都按首个定版日归一（首日 = 100），首日的基准涨跌被吞掉。基准某天缺收盘就是 null（断开），不顺延（同 QuantDinger
//   backend_api_python/app/services/backtest/metrics.py 的 _align_curves_and_returns 只取两边都有的点，brokermr810/QuantDinger@08da2f4）。
// - 当日还没收盘的点（provisional）单列，settled: false，不进最大回撤与超额汇总；TSP 只在总览里写「估算」，曲线上不区分。
// - 最大回撤按定版点算，峰值从初始资金起（TSP 的 max_drawdown 从第一个定版点起）。

export type DayClose = {
  /** 交易日（YYYY-MM-DD，调用方按交易所时区定）。 */
  day: string
  /** 这一天的收盘时刻（毫秒）：到了这一刻才算定版，之前的成交算进这一天。 */
  settleAt: number
  close: string
}

export type NavInstrument = {
  instrument: string
  spec: SpecIn
  fills: readonly FillIn[]
  closes: readonly DayClose[]
}

export type NavInput = {
  /** 账户币种：盈亏与手续费只算这个币种的（别的币种单列 otherFees，不折算）。 */
  currency: string
  /** 初始资金；没设是 null（这时净值只是累计净盈亏，收益率、超额、回撤比例都没有）。 */
  initialCash: string | null
  /** 账户起点：收盘在它之后的交易日才有点。 */
  start: number
  /** 现在（回放到的时刻）：收盘在它之后的不定版，也不看它之后的成交。 */
  asOf: number
  instruments: readonly NavInstrument[]
  /** 基准的日收盘；不对比时 null。 */
  benchmark: readonly DayClose[] | null
  /** 当日还没收盘的估算点：品种 → 最新价（没有的退到最近收盘并标 stale）；不给就不画。 */
  provisional?: { day: string; prices: Readonly<Record<string, string | null>> } | null
}

export type NavPoint = {
  day: string
  /** 定版点是收盘时刻；估算点是 asOf。 */
  time: number
  settled: boolean
  /** 净值；有持仓却从没有过价格时 null。 */
  nav: Dec | null
  /** 持仓市值（有符号数量 × 价格 × 合约乘数，只算线性品种）；cash = nav − marketValue。 */
  marketValue: Dec | null
  realized: Dec
  fees: Dec
  unrealized: Dec | null
  /** 用了更早收盘价的品种（停牌，或估算点没有最新价）。 */
  stale: string[]
  /** 有持仓却没有任何价格的品种。 */
  missing: string[]
  /**
   * 盈亏币种跟账户币种不同、又不折算的品种（例：币本位合约盈亏是 BTC，账户是 USD）：它的盈亏算不进净值，
   * 这一天净值是 null，不把它当 0 算成一条平线（#2716 评审 P2 的同类量纲问题）。
   */
  foreign: string[]
  /** 基准当日收盘；不对比或当日缺是 null。 */
  benchmark: Dec | null
  /** 累计收益率 = 净值 ÷ 初始资金 − 1。 */
  navReturn: number | null
  benchReturn: number | null
  /** 累计超额 = 账户累计收益率 − 基准累计收益率（算术差）。 */
  excess: number | null
  /** 离此前峰值的距离（≤ 0）；估算点也给，但不进汇总。 */
  drawdown: Dec | null
  drawdownRatio: number | null
}

export type NavSummary = {
  settledDays: number
  finalNav: Dec | null
  navReturn: number | null
  benchReturn: number | null
  excess: number | null
  /** 最大回撤（金额，≤ 0）与它对应的比例（≤ 0）：按比例取最深的那一处。初始资金没设时按金额取。 */
  maxDrawdown: Dec
  maxDrawdownRatio: number | null
  /** 最深那一处的日子。 */
  maxDrawdownDay: string | null
}

export type NavSeries = {
  points: NavPoint[]
  benchmarkBase: { day: string; close: Dec; fromFirst: boolean } | null
  summary: NavSummary
  /** 不是账户币种的手续费（不折算，也没算进净值）。 */
  otherFees: Money[]
}

type Session = { day: string; settleAt: number }

/** 交易日历：各品种与基准的收盘日并起来，按收盘时刻排；同一天取最晚的收盘时刻。 */
function calendar(input: NavInput): Session[] {
  const byDay = new Map<string, number>()
  const add = (list: readonly DayClose[]) => {
    for (const item of list) byDay.set(item.day, Math.max(byDay.get(item.day) ?? item.settleAt, item.settleAt))
  }
  for (const item of input.instruments) add(item.closes)
  if (input.benchmark) add(input.benchmark)
  return [...byDay]
    .map(([day, settleAt]) => ({ day, settleAt }))
    .filter((session) => session.settleAt > input.start && session.settleAt <= input.asOf)
    .sort((a, b) => a.settleAt - b.settleAt || (a.day < b.day ? -1 : 1))
}

/** 到 settleAt（含）为止最后一个收盘价，和它是不是当天的。 */
function closeOn(
  closes: readonly DayClose[],
  day: string,
  settleAt: number,
): { close: string; stale: boolean; day: string } | null {
  let found: DayClose | null = null
  for (const item of closes) if (item.settleAt <= settleAt && (!found || item.settleAt >= found.settleAt)) found = item
  return found ? { close: found.close, stale: found.day !== day, day: found.day } : null
}

type Valued = Omit<NavPoint, 'day' | 'time' | 'settled' | 'benchmark' | 'benchReturn' | 'excess' | 'navReturn'>

function valueAt(
  input: NavInput,
  cutoff: number,
  priceOf: (item: NavInstrument) => { close: string; stale: boolean } | null,
  otherFees: Map<string, Dec> | null,
): Valued {
  let realized = ZERO
  let fees = ZERO
  let unrealized = ZERO
  let marketValue: Dec | null = ZERO
  const stale: string[] = []
  const missing: string[] = []
  const foreign: string[] = []
  for (const item of input.instruments) {
    const fills = item.fills.filter((fill) => fill.time <= cutoff)
    if (fills.length === 0) continue
    const paired = pairFills(fills, item.spec, 'fifo')
    const currency = pnlCurrency(item.spec)
    if (currency !== input.currency) foreign.push(item.instrument)
    for (const money of paired.realizedPnl)
      if (money.currency === input.currency) realized = realized.plus(money.amount)
    for (const money of paired.fees) {
      if (money.currency === input.currency) fees = fees.plus(money.amount)
      else if (otherFees) otherFees.set(money.currency, (otherFees.get(money.currency) ?? ZERO).plus(money.amount))
    }
    if (paired.position.lots.length === 0) continue
    const price = priceOf(item)
    if (!price) {
      missing.push(item.instrument)
      continue
    }
    if (price.stale) stale.push(item.instrument)
    const floating = unrealizedPnl(paired.position, item.spec, price.close)
    if (floating && floating.currency === input.currency) unrealized = unrealized.plus(floating.amount)
    if (currency === input.currency && item.spec.kind !== 'inverse' && marketValue)
      marketValue = marketValue.plus(
        dec(paired.position.qty).times(dec(price.close)).times(dec(item.spec.contractSize)),
      )
    else marketValue = null
  }
  const base = input.initialCash === null ? ZERO : dec(input.initialCash)
  const ok = missing.length === 0 && foreign.length === 0
  return {
    nav: ok ? base.plus(realized).minus(fees).plus(unrealized) : null,
    marketValue: ok ? marketValue : null,
    realized,
    fees,
    unrealized: ok ? unrealized : null,
    stale,
    missing,
    foreign,
    drawdown: null,
    drawdownRatio: null,
  }
}

const ratio = (value: Dec, base: Dec): number | null => (base.gt(0) ? value.div(base).minus(1).toNumber() : null)

export function buildDailyNav(input: NavInput): NavSeries {
  const sessions = calendar(input)
  const base = input.initialCash === null ? null : dec(input.initialCash)
  const otherFees = new Map<string, Dec>()

  // 基准起点：起点之前最后一个收盘；没有就是第一个定版日的收盘
  let benchmarkBase: NavSeries['benchmarkBase'] = null
  if (input.benchmark) {
    const before = closeOn(input.benchmark, '', input.start)
    const first = sessions
      .map((session) => input.benchmark!.find((item) => item.day === session.day))
      .find((item) => item !== undefined)
    if (before) benchmarkBase = { day: before.day, close: dec(before.close), fromFirst: false }
    else if (first) benchmarkBase = { day: first.day, close: dec(first.close), fromFirst: true }
  }
  const benchOf = (day: string): Dec | null => {
    const found = input.benchmark?.find((item) => item.day === day)
    return found ? dec(found.close) : null
  }
  const withBench = (point: Omit<NavPoint, 'benchmark' | 'benchReturn' | 'excess' | 'navReturn'>): NavPoint => {
    const benchmark = benchOf(point.day)
    const navReturn = point.nav && base ? ratio(point.nav, base) : null
    const benchReturn = benchmark && benchmarkBase ? ratio(benchmark, benchmarkBase.close) : null
    return {
      ...point,
      benchmark,
      navReturn,
      benchReturn,
      excess: navReturn !== null && benchReturn !== null ? navReturn - benchReturn : null,
    }
  }

  let peak: Dec = base ?? ZERO
  let maxDrawdown = ZERO
  let maxDrawdownRatio: number | null = base && base.gt(0) ? 0 : null
  let maxDrawdownDay: string | null = null
  const points: NavPoint[] = []
  const track = (valued: Valued, record: boolean, day: string): Valued => {
    if (valued.nav === null) return valued
    const candidatePeak = valued.nav.gt(peak) ? valued.nav : peak
    const drawdown = valued.nav.minus(candidatePeak)
    // 没设初始资金时净值只是累计净盈亏，比例没有意义
    const drawdownRatio = base && base.gt(0) && candidatePeak.gt(0) ? drawdown.div(candidatePeak).toNumber() : null
    if (record) {
      peak = candidatePeak
      const deeper =
        drawdownRatio !== null && maxDrawdownRatio !== null
          ? drawdownRatio < maxDrawdownRatio
          : drawdown.lt(maxDrawdown)
      if (deeper) {
        maxDrawdown = drawdown
        maxDrawdownRatio = drawdownRatio
        maxDrawdownDay = day
      }
    }
    return { ...valued, drawdown, drawdownRatio }
  }

  sessions.forEach((session, index) => {
    const last = index === sessions.length - 1
    const valued = valueAt(
      input,
      session.settleAt,
      (item) => closeOn(item.closes, session.day, session.settleAt),
      last ? otherFees : null,
    )
    points.push(
      withBench({ day: session.day, time: session.settleAt, settled: true, ...track(valued, true, session.day) }),
    )
  })
  if (sessions.length === 0 && input.asOf > input.start) {
    // 还没有定版日：手续费仍按到现在的成交汇总一次
    valueAt(input, input.asOf, () => null, otherFees)
  }

  const lastSettled = sessions.at(-1)
  const provisional = input.provisional
  if (provisional && (!lastSettled || (provisional.day !== lastSettled.day && input.asOf > lastSettled.settleAt))) {
    const valued = valueAt(
      input,
      input.asOf,
      (item) => {
        const price = provisional.prices[item.instrument]
        if (price) return { close: price, stale: false }
        const fallback = closeOn(item.closes, '', input.asOf)
        return fallback ? { close: fallback.close, stale: true } : null
      },
      null,
    )
    // 估算点：基准没有当日收盘（还没收），不写超额
    const point = withBench({
      day: provisional.day,
      time: input.asOf,
      settled: false,
      ...track(valued, false, provisional.day),
    })
    points.push({ ...point, benchmark: null, benchReturn: null, excess: null })
  }

  const settled = points.filter((point) => point.settled)
  const final = settled.at(-1) ?? null
  return {
    points,
    benchmarkBase,
    summary: {
      settledDays: settled.length,
      finalNav: final?.nav ?? null,
      navReturn: final?.navReturn ?? null,
      benchReturn: final?.benchReturn ?? null,
      excess: final?.excess ?? null,
      maxDrawdown,
      maxDrawdownRatio,
      maxDrawdownDay,
    },
    otherFees: [...otherFees]
      .filter(([, amount]) => !amount.isZero())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, amount]) => ({ currency, amount: amount.toFixed() })),
  }
}
