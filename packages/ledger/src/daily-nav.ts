// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO, type Dec } from './num.ts'
import { pairFills, pnlCurrency, unrealizedPnl, type FillIn, type Leg, type SpecIn } from './pairing.ts'
import type { CostMethod, Money } from './types.ts'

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
// - 最大回撤按定版点算，峰值从初始资金起（TSP 的 max_drawdown 从第一个定版点起）；另给回撤区间（峰、谷、回到峰值的那天）。
// - 定版只追加、不改写（#2728）：TSP 的 _write_nav_line 同一天重跑会整行覆盖。这里每个定版点记两样：定版那一刻台账里已有的成交算出的
//   settledNav（之后不变），和现在的 nav；收盘之后才记进台账的成交（补成交，recordedAt 晚于收盘）、收盘之后删掉的成交（removedAt），
//   各记一条冲正（corrections，带时刻、原因、前后两个值与涉及的成交），按发生的先后追加。没有 recordedAt 的成交当成收盘前就在
//   （回放的成交时刻是回放时间、记账时刻是墙上时间，两者不可比，回放不传）。
// - 年化按定版的交易日数折算：(期末净值 ÷ 初始资金)^(一年交易日数 ÷ 定版天数) − 1，一年取几天由调用方按市场给（NAV_YEAR_DAYS）。

export type DayClose = {
  /** 交易日（YYYY-MM-DD，调用方按交易所时区定）。 */
  day: string
  /** 这一天的收盘时刻（毫秒）：到了这一刻才算定版，之前的成交算进这一天。 */
  settleAt: number
  close: string
}

/**
 * 一年按几个交易日折算年化（#2728 实现决定）。
 * 依据：A 股 242 —— 出处：上交所公布的 2024 年休市安排算出全年 242 个交易日（2023 年同为 242），待核对 2025 年起的日历；
 * 加密 365 —— 推导：全年无休，每个自然日都是交易日。
 */
export const NAV_YEAR_DAYS = { ashare: 242, crypto: 365 } as const

/**
 * 定版不到这么多个交易日不年化（年化写「—」并注明样本不足）：几天的收益外推一年，数字会被放大几十倍，没有意义（#2732 评审）。
 * 依据：推导——一个月的交易日，A 股 242 ÷ 12 ≈ 20；同量级的出处是 Wealthfolio 的「区间不满 30 天不年化」
 * （crates/portfolio-engine/src/measure.rs，commit 7e99c7e8b2dd85ffcbe351aedc69a4218b43d1a2，2026-11-16 读，见 portfolio/performance.ts），
 * 30 个自然日约合 21 个交易日。加密全年交易，20 个交易日就是 20 天，同样取 20。
 */
export const NAV_MIN_ANNUALIZE_DAYS = 20

/** 净值用的成交：配对的输入，加上它什么时候记进台账、什么时候被删（都可选）。 */
export type NavFill = FillIn & {
  /** 记进台账的时刻（批次时刻）；不给当成收盘前就在。晚于某天收盘、成交时刻又在那天收盘前的，是那天的补成交。 */
  recordedAt?: number
  /** 删掉的时刻（墓碑）；没删是 null 或不给。 */
  removedAt?: number | null
}

export type NavInstrument = {
  instrument: string
  /** 不提供时沿用 FIFO 净持仓。双向账户的调用者须按方向拆分成交，各腿共用同一份收盘价。 */
  costMethod?: CostMethod
  leg?: Leg
  spec: SpecIn
  fills: readonly NavFill[]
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
  /** 一年按几个交易日折算年化（NAV_YEAR_DAYS）；不给就不算年化。 */
  yearDays?: number
}

/** 冲正的原因：收盘后补记的成交；收盘后删掉的成交。 */
export type NavCorrectionReason = 'lateFill' | 'removedFill'

/** 一条冲正：某天定版以后，这一刻台账的变化改了那天的净值。只追加。 */
export type NavCorrection = {
  /** 冲正发生的时刻（补记或删除的时刻）。 */
  at: number
  reasons: NavCorrectionReason[]
  /** 这一刻补记或删掉的、成交时刻在那天收盘前的成交。 */
  fillIds: string[]
  previous: Dec | null
  nav: Dec | null
}

export type NavPoint = {
  day: string
  /** 定版点是收盘时刻；估算点是 asOf。 */
  time: number
  settled: boolean
  /** 净值（含全部冲正，现在的值）；有持仓却从没有过价格时 null。 */
  nav: Dec | null
  /** 定版那一刻的净值（只用当时台账里已有的成交），之后不变；估算点同 nav。 */
  settledNav: Dec | null
  /** 定版之后的冲正，按时刻先后；没有是空。 */
  corrections: NavCorrection[]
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
  /** 最深那一处的日子（谷）。 */
  maxDrawdownDay: string | null
  /** 回撤区间：峰（null 是账户起点的初始资金）、谷、回到峰值的那天（还没回到是 null）。没有回撤是 null。 */
  maxDrawdownRange: {
    peak: { day: string; time: number } | null
    trough: { day: string; time: number }
    recovered: { day: string; time: number } | null
  } | null
  /** 年化收益；没给一年天数、定版不到 NAV_MIN_ANNUALIZE_DAYS 个交易日、没设初始资金或净值不是正数时 null。 */
  annualized: number | null
  /** 年化为什么没有：tooFewDays 定版的交易日不够（界面写「样本不足 N 个交易日」）；有年化或别的原因是 null。 */
  annualizedReason: 'tooFewDays' | null
  /** 有冲正的定版日数。 */
  correctedDays: number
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

type Valued = Omit<
  NavPoint,
  'day' | 'time' | 'settled' | 'benchmark' | 'benchReturn' | 'excess' | 'navReturn' | 'settledNav' | 'corrections'
>

/** 在 at 这一刻，台账里有没有这笔成交（已经记进来、还没删）。 */
const knownAt = (fill: NavFill, at: number): boolean =>
  (fill.recordedAt === undefined || fill.recordedAt <= at) &&
  (fill.removedAt === undefined || fill.removedAt === null || fill.removedAt > at)

function valueAt(
  input: NavInput,
  cutoff: number,
  priceOf: (item: NavInstrument) => { close: string; stale: boolean } | null,
  otherFees: Map<string, Dec> | null,
  /** 按台账在哪一刻的样子算：只看那一刻已经记进来、还没删的成交。 */
  ledgerAt: number = input.asOf,
): Valued {
  let realized = ZERO
  let fees = ZERO
  let unrealized = ZERO
  let marketValue: Dec | null = ZERO
  const stale: string[] = []
  const missing: string[] = []
  const foreign: string[] = []
  for (const item of input.instruments) {
    const fills = item.fills.filter((fill) => fill.time <= cutoff && knownAt(fill, ledgerAt))
    if (fills.length === 0) continue
    const paired = pairFills(fills, item.spec, item.costMethod, item.leg)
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
  const settled = buildSettled(input)
  return input.provisional ? withProvisional(settled, input) : settled
}

/**
 * 给已经算好的定版序列（provisional 不给时 buildDailyNav 的结果）补上当日的估算点。定版的部分跟最新价无关，界面在最新价每跳一次时
 * 只重算这一点（一个品种一次配对），不重算整条（一万笔成交 × 六十个交易日约一秒，2026-12-06 本机 vp test 实测）。
 */
export function withProvisional(series: NavSeries, input: NavInput): NavSeries {
  const provisional = input.provisional
  const points = series.points.filter((point) => point.settled)
  const lastSettled = points.at(-1)
  if (!provisional || (lastSettled && (provisional.day === lastSettled.day || input.asOf <= lastSettled.time)))
    return { ...series, points }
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
  const base = input.initialCash === null ? null : dec(input.initialCash)
  // 峰值：初始资金与各定版点里最高的（同 buildSettled 的 track）；估算点不进最大回撤与汇总
  let peak: Dec = base ?? ZERO
  for (const point of points) if (point.nav && point.nav.gt(peak)) peak = point.nav
  const nav = valued.nav
  const top = nav && nav.gt(peak) ? nav : peak
  const drawdown = nav ? nav.minus(top) : null
  // 估算点：基准没有当日收盘（还没收），不写超额
  points.push({
    ...valued,
    day: provisional.day,
    time: input.asOf,
    settled: false,
    settledNav: nav,
    corrections: [],
    drawdown,
    drawdownRatio: drawdown && base && base.gt(0) && top.gt(0) ? drawdown.div(top).toNumber() : null,
    navReturn: nav && base ? ratio(nav, base) : null,
    benchmark: null,
    benchReturn: null,
    excess: null,
  })
  return { ...series, points }
}

function buildSettled(input: NavInput): NavSeries {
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
  let peakAt: { day: string; time: number } | null = null
  let maxDrawdown = ZERO
  let maxDrawdownRatio: number | null = base && base.gt(0) ? 0 : null
  let maxDrawdownDay: string | null = null
  let range: NavSummary['maxDrawdownRange'] = null
  let rangePeak: Dec | null = null
  const points: NavPoint[] = []
  const track = (valued: Valued, record: boolean, day: string, time: number): Valued => {
    if (valued.nav === null) return valued
    const candidatePeak = valued.nav.gt(peak) ? valued.nav : peak
    const drawdown = valued.nav.minus(candidatePeak)
    // 没设初始资金时净值只是累计净盈亏，比例没有意义
    const drawdownRatio = base && base.gt(0) && candidatePeak.gt(0) ? drawdown.div(candidatePeak).toNumber() : null
    if (record) {
      if (valued.nav.gt(peak)) peakAt = { day, time }
      peak = candidatePeak
      // 最深那一处之后第一次回到它的峰值：回撤区间到这天为止
      if (range && range.recovered === null && rangePeak && valued.nav.gte(rangePeak)) range.recovered = { day, time }
      const deeper =
        drawdownRatio !== null && maxDrawdownRatio !== null
          ? drawdownRatio < maxDrawdownRatio
          : drawdown.lt(maxDrawdown)
      if (deeper) {
        maxDrawdown = drawdown
        maxDrawdownRatio = drawdownRatio
        maxDrawdownDay = day
        range = { peak: peakAt, trough: { day, time }, recovered: null }
        rangePeak = peak
      }
    }
    return { ...valued, drawdown, drawdownRatio }
  }

  /**
   * 这一天定版以后台账的变化（补记、删掉成交时刻在收盘前的成交），按时刻先后，到 asOf 为止；同一刻的几笔并成一条。
   * 回放不传 recordedAt / removedAt，这里是空的。
   */
  const changesAfter = (settleAt: number): { at: number; reasons: Set<NavCorrectionReason>; fillIds: string[] }[] => {
    const byTime = new Map<number, { reasons: Set<NavCorrectionReason>; fillIds: string[] }>()
    const add = (at: number, reason: NavCorrectionReason, id: string) => {
      if (at <= settleAt || at > input.asOf) return
      const entry = byTime.get(at) ?? { reasons: new Set<NavCorrectionReason>(), fillIds: [] }
      entry.reasons.add(reason)
      if (!entry.fillIds.includes(id)) entry.fillIds.push(id)
      byTime.set(at, entry)
    }
    for (const item of input.instruments)
      for (const fill of item.fills) {
        if (fill.time > settleAt) continue
        if (fill.recordedAt !== undefined) add(fill.recordedAt, 'lateFill', fill.id)
        // 收盘后才记进来、又在之后删掉的：补的那一刻、删的那一刻各是一条（净值先变后回到原样，两条都留着，不抵消）
        if (fill.removedAt !== undefined && fill.removedAt !== null) add(fill.removedAt, 'removedFill', fill.id)
      }
    return [...byTime]
      .sort(([a], [b]) => a - b)
      .map(([at, entry]) => ({ at, reasons: entry.reasons, fillIds: entry.fillIds }))
  }
  const sameNav = (a: Dec | null, b: Dec | null) => (a === null ? b === null : b !== null && a.eq(b))

  sessions.forEach((session, index) => {
    const last = index === sessions.length - 1
    const priceOf = (item: NavInstrument) => closeOn(item.closes, session.day, session.settleAt)
    const valued = valueAt(input, session.settleAt, priceOf, last ? otherFees : null)
    // 定版那一刻的台账算一次（之后不变）；之后每一次变化追加一条冲正
    const changes = changesAfter(session.settleAt)
    const settledNav =
      changes.length === 0 ? valued.nav : valueAt(input, session.settleAt, priceOf, null, session.settleAt).nav
    const corrections: NavCorrection[] = []
    let previous = settledNav
    for (const change of changes) {
      const nav = valueAt(input, session.settleAt, priceOf, null, change.at).nav
      // 净值没变的变化（例：补记的成交在这天收盘前开、又在收盘前平，价差为零且没有费用）不算冲正
      if (sameNav(nav, previous)) continue
      corrections.push({ at: change.at, reasons: [...change.reasons], fillIds: change.fillIds, previous, nav })
      previous = nav
    }
    points.push(
      withBench({
        day: session.day,
        time: session.settleAt,
        settled: true,
        settledNav,
        corrections,
        ...track(valued, true, session.day, session.settleAt),
      }),
    )
  })
  if (sessions.length === 0 && input.asOf > input.start) {
    // 还没有定版日：手续费仍按到现在的成交汇总一次
    valueAt(input, input.asOf, () => null, otherFees)
  }

  const settled = points.filter((point) => point.settled)
  const final = settled.at(-1) ?? null
  // 年化：(期末净值 ÷ 初始资金)^(一年交易日数 ÷ 定版天数) − 1；净值不是正数时没法开方，不给
  const tooFewDays = settled.length < NAV_MIN_ANNUALIZE_DAYS
  const annualized =
    input.yearDays && !tooFewDays && final?.nav && base && base.gt(0) && final.nav.gt(0)
      ? Math.pow(final.nav.div(base).toNumber(), input.yearDays / settled.length) - 1
      : null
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
      maxDrawdownRange: range,
      annualized,
      annualizedReason: input.yearDays && tooFewDays ? 'tooFewDays' : null,
      correctedDays: settled.filter((point) => point.corrections.length > 0).length,
    },
    otherFees: [...otherFees]
      .filter(([, amount]) => !amount.isZero())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, amount]) => ({ currency, amount: amount.toFixed() })),
  }
}

// ---- 选一段看盈亏 ----

/** 某一刻手里的一个仓位：按那一刻之前的成交配对，价是那天的收盘价。 */
export type NavHolding = {
  instrument: string
  /** 有符号数量。 */
  qty: string
  avgPrice: string | null
  /** 到那一刻最后一个收盘价；从来没有过是 null。 */
  close: string | null
  /** 用的是更早一天的收盘价（停牌、当天缺价）。 */
  stale: boolean
  /** 浮动盈亏，币种随品种；没有价是 null。 */
  unrealized: Money | null
}

/** 区间的一头：账户起点（day 是 null）或某个定版日的收盘。 */
export type NavPeriodEnd = { day: string | null; time: number; nav: Dec | null }

export type NavPeriod = {
  from: NavPeriodEnd
  to: NavPeriodEnd
  /** 期末净值 − 期初净值；有一头没有净值（缺价）就是 null，不拿别的日子顶。 */
  pnl: Dec | null
  /** 区间盈亏 ÷ 期初净值。 */
  ratio: number | null
  /** 区间盈亏的三个来源，realized + unrealized − fees = pnl。 */
  parts: { realized: Dec; unrealized: Dec; fees: Dec } | null
  /** 期末那一刻的仓位。 */
  holdings: NavHolding[]
}

/** at 这一刻手里的仓位；day 是它的交易日（判断收盘价是不是当天的）。 */
export function navHoldings(input: NavInput, day: string | null, at: number): NavHolding[] {
  return input.instruments.flatMap((item) => {
    const fills = item.fills.filter((fill) => fill.time <= at && knownAt(fill, input.asOf))
    const { position } = pairFills(fills, item.spec, item.costMethod, item.leg)
    if (position.lots.length === 0) return []
    const price = closeOn(item.closes, day ?? '', at)
    return [
      {
        instrument: item.instrument,
        qty: position.qty,
        avgPrice: position.avgPrice,
        close: price?.close ?? null,
        stale: price?.stale ?? false,
        unrealized: unrealizedPnl(position, item.spec, price?.close ?? null),
      },
    ]
  })
}

/**
 * 图上选中的一段：first、last 是点的下标，0 是账户起点（初始资金），1 起是各定版日。净值用现在的值（含冲正），跟图上的线一致；
 * 当日没收盘的估算点不在里面。没有定版日是 null。
 */
export function navPeriod(series: NavSeries, input: NavInput, first: number, last: number): NavPeriod | null {
  const settled = series.points.filter((point) => point.settled)
  if (settled.length === 0) return null
  const end = Math.min(Math.max(last, 1), settled.length)
  const begin = Math.min(Math.max(first, 0), end - 1)
  const to = settled[end - 1]!
  const from = begin === 0 ? null : settled[begin - 1]!
  const opening = from ? from.nav : input.initialCash === null ? ZERO : dec(input.initialCash)
  const pnl = opening && to.nav ? to.nav.minus(opening) : null
  return {
    from: { day: from?.day ?? null, time: from?.time ?? input.start, nav: opening },
    to: { day: to.day, time: to.time, nav: to.nav },
    pnl,
    // 没设初始资金时净值只是累计盈亏，除出来的比例没有意义
    ratio: pnl && opening?.gt(0) && input.initialCash !== null ? pnl.div(opening).toNumber() : null,
    parts:
      pnl && to.unrealized && (from === null || from.unrealized)
        ? {
            realized: to.realized.minus(from?.realized ?? ZERO),
            unrealized: to.unrealized.minus(from?.unrealized ?? ZERO),
            fees: to.fees.minus(from?.fees ?? ZERO),
          }
        : null,
    holdings: navHoldings(input, to.day, to.time),
  }
}
