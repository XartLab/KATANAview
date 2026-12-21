// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, parseDec, ZERO, type Dec } from '../num.ts'
import type { AccountSnapshot, Cashflow } from '../types.ts'
import { at } from '../at.ts'

// 收益表现（#1191，规格 #640「实现决定」第 4、5 条）：一个账户的时间加权收益（TWR），扣掉出入金。纯函数，不依赖 DOM 和 Node。
// 算法照 Wealthfolio（AGPL-3.0，https://github.com/afadil/wealthfolio，commit 7e99c7e8b2dd85ffcbe351aedc69a4218b43d1a2，
// 2026-11-16 读）crates/portfolio-engine/src/measure.rs 的 time_weighted_returns：相邻两个估值点一段，每段的收益连乘；
// 前面几个点的净值不是正数时链还没开始，跳过；开始以后再碰到不是正数的净值，这一段算不了，整个区间的 TWR 不给（不硬凑一个数）。
// 改写成 TS，十进制运算用台账的 num.ts。跟 Wealthfolio 不同的地方：
//   - 每段的收益照 #640 第 4 条：r = (V_后 − CF) / V_前 − 1。台账在记一笔出入金时立刻写一条快照（值是入账后的净值），所以出入金
//     落在子区间的末尾；Wealthfolio 按日估值，把入金算在当天开头（分母是 V_前 + 入金）。
//   - 出入金只认台账的 deposit、withdraw（外部进出）；资金费、利息、分红、手续费调整是账户自己的盈亏，不扣。
//     一段里有一笔不是快照计价币的出入金，这一段折算不了（台账里没有汇率，第一版按账户计价币算，#640 第 5 条），区间的 TWR 不给，
//     原因写 flowCurrency（同 Wealthfolio 的 TwrUnknownFlow）。
//   - 年化按自然日 365 折算，区间不满 365 天不年化（#1191；Wealthfolio 是 365.25 天、不满 30 天不年化）。
//   - 相邻两点相隔超过 36 小时记一个缺口（#1191：服务关着的时候没有快照，不补写、不插值，#640 第 3 条）。缺口两边照样连乘
//     （前后两个净值都是真的），曲线由画的人在缺口处断开。

/** 相邻两点相隔超过这么久算缺口（#1191 定的 36 小时：日切快照一天一条，晚一点没关系，隔一整天以上才是缺了）。 */
export const PERFORMANCE_GAP_MS = 36 * 3_600_000
/** 年化的一年（#1191：按自然日 365 折算）。 */
const YEAR_DAYS = 365
const DAY_MS = 86_400_000

export type PerformanceInput = {
  /** 一个账户的快照，按时间排好（没排好也行，这里会排）；删掉的（deletedAt 不是 null）不算。 */
  snapshots: readonly AccountSnapshot[]
  /** 同一个账户的出入金记录（全部，不只是区间里的：有没有出入金记录看全部）。 */
  cashflows: readonly Cashflow[]
  /** 区间，含两头（毫秒）；不给就是全部。 */
  from?: number | null
  to?: number | null
}

/** 曲线上的一点：这一刻的净值，与从区间第一个点到这一刻的累计 TWR。 */
export type PerformancePoint = { time: number; equity: string; twr: string }
/** 缺口：相邻两点 from、to 相隔超过 PERFORMANCE_GAP_MS，中间没有快照。 */
export type PerformanceGap = { from: number; to: number }
/**
 * 区间的 TWR 为什么不给：tooFewPoints 区间里不到两个点；noChain 净值一直不是正数；nonPositiveValue 链开始以后碰到不是正数的净值；
 * flowCurrency 有出入金不是快照的计价币；currencyChanged 快照的计价币中途变了。
 */
export type PerformanceReason = 'tooFewPoints' | 'noChain' | 'nonPositiveValue' | 'flowCurrency' | 'currencyChanged'

export type PerformanceResult = {
  points: PerformancePoint[]
  /** 区间收益（累计 TWR）；算不了是 null，原因在 reasons。 */
  twr: string | null
  /** 年化收益；区间不满 365 天、或 TWR 算不了是 null，原因在 annualizedReason。 */
  annualized: string | null
  annualizedReason: 'underOneYear' | 'noReturn' | null
  /** 最大回撤（正数，0.2 是从高点回落 20%），按累计 TWR 的净值曲线算；算不了是 null。 */
  maxDrawdown: string | null
  gaps: PerformanceGap[]
  /** 台账里这个账户一笔出入金都没有：收益里可能含出入金，不是真正的 TWR（#640 第 4 条）。 */
  noCashflows: boolean
  reasons: PerformanceReason[]
}

const FLOW_KINDS = new Set<Cashflow['kind']>(['deposit', 'withdraw'])

/**
 * 输出的收益、回撤留 12 位小数：中间每段的除法按 num.ts 的 18 位小数取舍，连乘几千段后末几位是舍入误差
 * （1.21 × 1150 ÷ 1100 算成 1.26500000000000000055）；12 位够收益表用（万亿分之一），舍掉的只是这层误差。
 */
const PLACES = 12
const out = (value: Dec) => canon(value.decimalPlaces(PLACES))

const live = <T extends { deletedAt: number | null }>(list: readonly T[]) =>
  list.filter((item) => item.deletedAt === null)

/** 一个账户在区间里的 TWR、年化、最大回撤、缺口。 */
export function accountPerformance(input: PerformanceInput): PerformanceResult {
  const from = input.from ?? -Infinity
  const to = input.to ?? Infinity
  const flows = live(input.cashflows).filter((flow) => FLOW_KINDS.has(flow.kind))
  const snapshots = live(input.snapshots)
    .filter((snapshot) => snapshot.time >= from && snapshot.time <= to)
    .map((snapshot) => ({ snapshot, equity: parseDec(snapshot.equity) }))
    .filter((item): item is { snapshot: AccountSnapshot; equity: Dec } => item.equity !== null)
    .sort((a, b) => a.snapshot.time - b.snapshot.time)
  const reasons = new Set<PerformanceReason>()
  const points: PerformancePoint[] = []
  const gaps: PerformanceGap[] = []
  const growth: Dec[] = []
  let factor = new D(1)
  let started = false
  snapshots.forEach(({ snapshot, equity }, index) => {
    if (index === 0) {
      points.push({ time: snapshot.time, equity: canon(equity), twr: '0' })
      return
    }
    const prev = at(snapshots, index - 1)
    if (snapshot.time - prev.snapshot.time > PERFORMANCE_GAP_MS)
      gaps.push({ from: prev.snapshot.time, to: snapshot.time })
    const inPeriod = flows.filter((flow) => flow.time > prev.snapshot.time && flow.time <= snapshot.time)
    let step: Dec | null = null
    if (snapshot.currency !== prev.snapshot.currency) reasons.add('currencyChanged')
    else if (inPeriod.some((flow) => flow.currency !== snapshot.currency)) reasons.add('flowCurrency')
    // BigNumber 的 0 也算 isPositive（正零），所以比大小，不用 isPositive / isNegative。
    else if (!prev.equity.gt(0)) {
      // 链开始以前的非正数净值跳过（同 Wealthfolio 的 leading negative prefix）；开始以后就算不了了。
      if (started) reasons.add('nonPositiveValue')
    } else if (equity.lt(0)) reasons.add('nonPositiveValue')
    else {
      const flow = inPeriod.reduce((sum, item) => sum.plus(parseDec(item.amount) ?? ZERO), ZERO)
      step = equity.minus(flow).div(prev.equity).minus(1)
    }
    if (step !== null) {
      factor = factor.times(step.plus(1))
      started = true
      growth.push(factor)
    }
    points.push({ time: snapshot.time, equity: canon(equity), twr: out(factor.minus(1)) })
  })
  if (snapshots.length < 2) reasons.add('tooFewPoints')
  else if (!started) reasons.add('noChain')
  const twr = reasons.size === 0 ? factor.minus(1) : null
  const span =
    snapshots.length < 2
      ? 0
      : (at(snapshots, snapshots.length - 1).snapshot.time - at(snapshots, 0).snapshot.time) / DAY_MS
  const annualizedReason = twr === null ? 'noReturn' : span < YEAR_DAYS ? 'underOneYear' : null
  return {
    points,
    twr: twr === null ? null : out(twr),
    annualized: twr === null || annualizedReason !== null ? null : annualize(twr, span),
    annualizedReason,
    maxDrawdown: twr === null ? null : out(maxDrawdown([new D(1), ...growth])),
    gaps,
    noCashflows: flows.length === 0,
    reasons: [...reasons],
  }
}

/**
 * 年化：(1 + R)^(365 / 天数) − 1。指数不是整数，十进制库算不了，按双精度算，留 12 位小数。
 * 亏光（R ≤ −1）年化也是 −1。
 */
function annualize(total: Dec, days: number): string {
  const base = total.plus(1).toNumber()
  if (base <= 0) return '-1'
  return canon(dec((base ** (YEAR_DAYS / days) - 1).toFixed(PLACES)))
}

/** 最大回撤：净值曲线（1 起步）上任一点比它之前的最高点回落的最大比例。 */
function maxDrawdown(growth: readonly Dec[]): Dec {
  let peak = at(growth, 0)
  let worst = ZERO
  for (const value of growth) {
    if (value.gt(peak)) peak = value
    const fall = peak.minus(value).div(peak)
    if (fall.gt(worst)) worst = fall
  }
  return worst
}
