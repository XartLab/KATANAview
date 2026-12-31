// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  parseDec,
  sumFees,
  ZERO,
  type ArrivalBasis,
  type Dec,
  type Fee,
  type InstrumentKind,
  type SliceMethod,
} from '@katanaview/ledger'
import { venueOf } from './execution-monitor'

// 同类订单哪批更贵（#1992）。纯函数：输入是已核对过的逐笔成交，输出按基准类型和计价币分开的汇总与分组。
// 口径：买 +1、卖 −1；滑点基点 = 方向 ×（成交价 − 基准价）÷ 基准价 × 10000，正数是多付；
// 汇总按基准名义金额（数量 × 合约面值 × 基准价）加权，也就是「滑点金额合计 ÷ 名义金额合计」。
// 缺基准、缺合约规格、币本位合约的成交不进汇总，只计数并写原因，不猜价、不用默认乘数。
// 手续费只和计价币相同的相加，异币分列；资金费不在成交里，不并入。

export const COST_DIMENSIONS = ['venue', 'instrument', 'method', 'side', 'size', 'hour'] as const
export type Dimension = (typeof COST_DIMENSIONS)[number]
export type SkipReason = 'no_benchmark' | 'not_stored' | 'no_spec' | 'inverse'
/**
 * 基准的种类：到达价的三种，加一种事后查的：before_fill 是服务自己存的逐笔成交里，订单第一笔成交时刻之前最近的一笔成交价。
 * 引擎只给订单最后更新时间、没有提交时间，所以只能按成交时刻；它只反映盘口跨价，不含等待成本。
 */
export type CostBasis = ArrivalBasis | 'before_fill' | 'order_book' | 'vwap' | 'twap'

/** 少于这么多笔不下结论。 */
export const MIN_SAMPLE = 5

export type CostFill = {
  method?: SliceMethod['kind'] | 'split'
  tradeId?: string
  key: string
  /** 订单身份，调用方保证同号不同合约不同值。 */
  order: string
  /** 已与本实例账户、委托和成交核对过的台账委托号。 */
  ledgerOrderId?: string
  instrument: string
  side: 'buy' | 'sell'
  time: number | null
  qty: string
  price: string
  /** 未回报为 null，明确零费与返佣都属于已回报。 */
  fees: readonly Fee[] | null
  /** 到达价的基准：基准价、种类、取价时刻与报价自己的时间戳；缺基准是 null。 */
  bench: { price: string; basis: CostBasis; time: number; dataTime: number | null } | null
  /** 事后去查过、当时的成交没存到。 */
  benchMissing?: 'not_stored'
  /** 缺合约规格是 null：不用默认乘数。 */
  spec: { kind: InstrumentKind; contractSize: string; quote: string } | null
}

export type PricedFill = {
  fill: CostFill
  basis: CostBasis | 'none'
  currency: string
  benchPrice: string
  /** 取价时报价多旧（毫秒），报价没带时间是 null。 */
  ageMs: number | null
  bps: string
  notional: string
  slippage: string
  fee: string
  otherFees: Fee[]
  /** 整张订单（本节内）的基准名义金额，分「订单大小」用。 */
  orderNotional: string
}

export type CostStats = {
  count: number
  orders: number
  notional: string
  /** 滑点金额，计价币，正数多付。 */
  slippage: string
  /** 滑点基点，按名义金额加权。 */
  bps: string
  /** 缺费时只保留已知小计，不用于比较或推断合计。 */
  missingFees: number
  /** 逐笔都已报费且可以同币计入。异币费用不得用计价币小计代替。 */
  feesComplete: boolean
  /** 同计价币的手续费，返佣为负。 */
  fee: string
  otherFees: Fee[]
  /** 滑点加同币手续费。 */
  cost: string
  /** 只算手续费的组里，缺任一笔名义金额就没有可比的分母。 */
  costBps: string | null
}

export type CostSection = { basis: CostBasis | 'none'; currency: string; rows: PricedFill[]; stats: CostStats }

export type CostReport = {
  total: number
  usable: number
  skipped: Record<SkipReason, number>
  /** 不能算的那些成交各自带的手续费，没并入任何合计。 */
  skippedFees: Fee[]
  truncated: boolean
  sections: CostSection[]
  /** 一笔滑点都算不出的成交，只算手续费：按计价币各一节，滑点恒为 0，不含在 sections 里。 */
  feeSections: CostSection[]
}

const compare = (a: string, b: string) => dec(a).comparedTo(b) ?? 0
const compareRate = (a: string | null, b: string | null) =>
  a === null || b === null ? Number(a !== null) - Number(b !== null) : compare(a, b)
export const BASIS_ORDER: readonly (CostBasis | 'none')[] = [
  'mid',
  'last',
  'mark',
  'before_fill',
  'order_book',
  'vwap',
  'twap',
  'none',
]
const bpsOf = (amount: Dec, notional: Dec) =>
  notional.isZero() ? ZERO : amount.div(notional).times(10_000).decimalPlaces(4)

// 不拿整笔的滑点冒充损耗。异币费用缺成交时汇率时，它所在的成交也不能进入同币小计。
export const feeGap = (row: PricedFill) => row.fill.fees === null || row.otherFees.some((f) => !dec(f.amount).isZero())

const comparable = (s: CostStats) => (s.feesComplete ? s.costBps : null)

export function statsOf(rows: readonly PricedFill[]): CostStats {
  let notional = ZERO
  let slippage = ZERO
  let fee = ZERO
  const others: Fee[] = []
  for (const row of rows) {
    notional = notional.plus(row.notional)
    slippage = slippage.plus(row.slippage)
    fee = fee.plus(row.fee)
    others.push(...row.otherFees)
  }
  const cost = slippage.plus(fee)
  const missingFees = rows.filter(({ fill }) => fill.fees === null).length
  return {
    count: rows.length,
    orders: new Set(rows.map((row) => row.fill.order)).size,
    notional: canon(notional),
    slippage: canon(slippage),
    bps: canon(bpsOf(slippage, notional)),
    fee: canon(fee),
    otherFees: sumFees(others),
    missingFees,
    feesComplete: !rows.some(feeGap),
    cost: canon(cost),
    costBps: missingFees || rows.some((row) => dec(row.notional).isZero()) ? null : canon(bpsOf(cost, notional)),
  }
}

function price(fill: CostFill): PricedFill | SkipReason {
  const { bench, spec } = fill
  if (!bench) return fill.benchMissing === 'not_stored' ? 'not_stored' : 'no_benchmark'
  if (!spec?.quote || !parseDec(spec.contractSize)?.gt(0)) return 'no_spec'
  if (spec.kind === 'inverse') return 'inverse'
  const base = dec(bench.price)
  if (!base.gt(0)) return 'no_benchmark'
  const sign = fill.side === 'buy' ? 1 : -1
  const qty = dec(fill.qty).times(spec.contractSize)
  const move = dec(fill.price).minus(base)
  const notional = qty.times(base)
  const slippage = move.times(sign).times(qty)
  let fee = ZERO
  const otherFees: Fee[] = []
  for (const item of fill.fees ?? []) {
    if (item.currency === spec.quote) fee = fee.plus(item.amount)
    else otherFees.push(item)
  }
  return {
    fill,
    basis: bench.basis,
    currency: spec.quote,
    benchPrice: bench.price,
    ageMs: bench.dataTime === null ? null : bench.time - bench.dataTime,
    bps: canon(bpsOf(slippage, notional)),
    notional: canon(notional),
    slippage: canon(slippage),
    fee: canon(fee),
    otherFees,
    orderNotional: '0',
  }
}

/** 没有滑点可算的成交，只留手续费：基准取成交价自己（滑点 0），名义金额缺规格或币本位时记 0。 */
function feeRow(fill: CostFill): PricedFill {
  const { spec } = fill
  const linear = spec?.quote && spec.kind !== 'inverse' && parseDec(spec.contractSize)?.gt(0)
  const notional = linear ? dec(fill.qty).times(spec.contractSize).times(fill.price) : ZERO
  const currency = spec?.quote ?? fill.fees?.[0]?.currency ?? ''
  let fee = ZERO
  const otherFees: Fee[] = []
  for (const item of fill.fees ?? []) {
    if (item.currency === currency) fee = fee.plus(item.amount)
    else otherFees.push(item)
  }
  return {
    fill,
    basis: 'none',
    currency,
    benchPrice: fill.price,
    ageMs: null,
    bps: '0',
    notional: canon(notional),
    slippage: '0',
    fee: canon(fee),
    otherFees,
    orderNotional: '0',
  }
}

function sectionsOf(rows: PricedFill[]): CostSection[] {
  const buckets = new Map<string, PricedFill[]>()
  for (const row of rows) {
    const key = `${row.basis}\u0000${row.currency}`
    buckets.set(key, [...(buckets.get(key) ?? []), row])
  }
  const sections = [...buckets.values()].map((members) => {
    const totals = new Map<string, Dec | null>()
    for (const row of members) {
      const prev = totals.get(row.fill.order)
      totals.set(row.fill.order, prev === null || dec(row.notional).isZero() ? null : (prev ?? ZERO).plus(row.notional))
    }
    const sized = members.map((row) => ({ ...row, orderNotional: canon(totals.get(row.fill.order) ?? ZERO) }))
    return { basis: sized[0].basis, currency: sized[0].currency, rows: sized, stats: statsOf(sized) }
  })
  return sections.sort(
    (a, b) => b.rows.length - a.rows.length || BASIS_ORDER.indexOf(a.basis) - BASIS_ORDER.indexOf(b.basis),
  )
}

export function costReport(fills: readonly CostFill[], options: { truncated?: boolean } = {}): CostReport {
  const skipped: Record<SkipReason, number> = { no_benchmark: 0, not_stored: 0, no_spec: 0, inverse: 0 }
  const skippedFees: Fee[] = []
  const priced: PricedFill[] = []
  const unpriced: PricedFill[] = []
  for (const fill of fills) {
    const row = price(fill)
    if (typeof row === 'string') {
      skipped[row] += 1
      skippedFees.push(...(fill.fees ?? []))
      unpriced.push(feeRow(fill))
    } else priced.push(row)
  }
  return {
    total: fills.length,
    usable: priced.length,
    skipped,
    skippedFees: sumFees(skippedFees),
    truncated: options.truncated ?? false,
    sections: sectionsOf(priced),
    feeSections: sectionsOf(unpriced),
  }
}

// 按观测区间联查本实例成交。日期/月份取完整选区，中断时段仅取中断内成交，右端不重复计入。
export function activityDuring(fills: readonly CostFill[], symbol: string, from: number, to: number) {
  const matched = fills.filter((f) => f.instrument === symbol && f.time !== null && f.time >= from && f.time < to)
  const report = costReport(matched)
  return [...report.sections, ...report.feeSections]
}

// ---- 分组 ----

// 日报按 UTC 日结算。各实例独立算订单与手续费，只有同计价币、同基准的损耗率才相互排序。
export function dailyCosts<T>(instances: ReadonlyMap<T, readonly CostFill[]>, now: number, day?: number) {
  const utcDay = (time: number) => Math.floor(time / 86_400_000) * 86_400_000
  const start = utcDay(day ?? now)
  const end = Math.min(start + 86_400_000, now + 1)
  const days = new Set<number>()
  const rows: { instance: T; section: CostSection }[] = []
  let untimed = 0
  for (const [instance, fills] of instances) {
    const today = fills.filter(({ time }) => {
      if (time === null || !Number.isSafeInteger(time)) {
        untimed++
        return false
      }
      if (time > now || time < 0 || time > 8_640_000_000_000_000) return false
      days.add(utcDay(time))
      return time >= start && time < end
    })
    const { sections, feeSections } = costReport(today)
    for (const section of [...sections, ...feeSections]) rows.push({ instance, section })
  }
  rows.sort(
    ({ section: a }, { section: b }) =>
      a.currency.localeCompare(b.currency) ||
      a.basis.localeCompare(b.basis) ||
      compareRate(comparable(b.stats), comparable(a.stats)),
  )
  return {
    period: [start, end] as const,
    rows,
    untimed,
    days: [...days].filter((d) => d < utcDay(now)).sort((a, b) => b - a),
  }
}

export type DailyDimension = 'venue' | 'instrument' | 'hour' | 'method'
type DailyRow<T> = { instance: T; section: CostSection }

// 同一订单可能在多个实例重号。先在各实例里分组和去重，再按币种、基准合并金额。
export function dailyBreakdown<T>(rows: DailyRow<T>[], period: readonly [number, number], dimension: DailyDimension) {
  const buckets = new Map<string, { value: string; members: DailyRow<T>[] }>()
  for (const { instance, section } of rows) {
    const groups = groupCosts(section.rows, [dimension], (ms) => new Date(ms).getUTCHours())
    for (const { labels, rows: fills, stats } of groups) {
      const value = labels[dimension]!
      const key = JSON.stringify([section.currency, section.basis, value])
      const members = buckets.get(key)?.members ?? []
      members.push({ instance, section: { ...section, rows: fills, stats } })
      buckets.set(key, { value, members })
    }
  }
  return [...buckets]
    .map(([key, { value, members }]) => {
      const { basis, currency } = members[0].section
      // 日报与时段都按 UTC 分组，右端开区间和下钻使用同一边界。
      const start = period[0] + hourStart(new Date(members[0].section.rows[0].fill.time!).getUTCHours()) * 3_600_000
      const range = dimension === 'hour' ? ([start, Math.min(period[1], start + 6 * 3_600_000)] as const) : period
      const stats = statsOf(members.flatMap((m) => m.section.rows))
      stats.orders = members.reduce((n, m) => n + m.section.stats.orders, 0)
      return { key, members, value, range, basis, currency, stats }
    })
    .sort(
      (a, b) =>
        a.currency.localeCompare(b.currency) ||
        a.basis.localeCompare(b.basis) ||
        compareRate(b.stats.feesComplete ? b.stats.cost : null, a.stats.feesComplete ? a.stats.cost : null) ||
        a.value.localeCompare(b.value),
    )
}

export type SizeBucket = 'none' | '<1k' | '1k-10k' | '10k-100k' | '>100k'
export type HourBucket = '00-06' | '06-12' | '12-18' | '18-24' | 'none'

const sizeOf = (notional: string): SizeBucket => {
  const value = dec(notional)
  if (value.isZero()) return 'none'
  if (value.lt(1_000)) return '<1k'
  if (value.lt(10_000)) return '1k-10k'
  return value.lt(100_000) ? '10k-100k' : '>100k'
}

/** 某个时区里的钟点，0–23。 */
export function hourIn(timeZone: string): (ms: number) => number {
  const format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone })
  return (ms) => Number(format.format(ms))
}

const hourStart = (hour: number) => Math.floor(hour / 6) * 6
const hourBucket = (time: number | null, hourOf: (ms: number) => number): HourBucket => {
  if (time === null) return 'none'
  const start = hourStart(hourOf(time))
  return `${String(start).padStart(2, '0')}-${String(start + 6).padStart(2, '0')}` as HourBucket
}

export type CostGroup = {
  key: string
  labels: Partial<Record<Dimension, string>>
  rows: PricedFill[]
  stats: CostStats
  /** 够 5 笔，可以下结论。 */
  enough: boolean
}

export function groupCosts(
  rows: readonly PricedFill[],
  dimensions: readonly Dimension[],
  hourOf: (ms: number) => number,
): CostGroup[] {
  const used = COST_DIMENSIONS.filter((dimension) => dimensions.includes(dimension))
  const groups = new Map<string, { labels: Partial<Record<Dimension, string>>; rows: PricedFill[] }>()
  for (const row of rows) {
    const labels: Partial<Record<Dimension, string>> = {}
    for (const dimension of used)
      labels[dimension] =
        dimension === 'method'
          ? (row.fill.method ?? 'unknown')
          : dimension === 'venue'
            ? venueOf(row.fill.instrument)
            : dimension === 'instrument'
              ? row.fill.instrument
              : dimension === 'side'
                ? row.fill.side
                : dimension === 'size'
                  ? sizeOf(row.orderNotional)
                  : hourBucket(row.fill.time, hourOf)
    const key = JSON.stringify(used.map((dimension) => labels[dimension]))
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { labels, rows: [row] })
  }
  return [...groups]
    .map(([key, { labels, rows: members }]) => {
      const stats = statsOf(members)
      return { key, labels, rows: members, stats, enough: stats.count >= MIN_SAMPLE }
    })
    .sort(
      (a, b) =>
        Number(b.stats.feesComplete) - Number(a.stats.feesComplete) ||
        Number(b.enough) - Number(a.enough) ||
        compareRate(comparable(b.stats), comparable(a.stats)) ||
        compare(b.stats.notional, a.stats.notional) ||
        a.key.localeCompare(b.key),
    )
}

export type CostOrder = { key: string; rows: PricedFill[]; stats: CostStats }

/** 只有整组明细都指向同一张台账委托才提供追踪入口。 */
export function costTraceId(order: CostOrder): string | null {
  const id = order.rows[0]?.fill.ledgerOrderId
  return id && order.rows.every((row) => row.fill.ledgerOrderId === id) ? id : null
}

/** 一批里的订单，贵的在前。 */
export function groupOrders(group: Pick<CostGroup, 'rows'>): CostOrder[] {
  const orders = new Map<string, PricedFill[]>()
  for (const row of group.rows) orders.set(row.fill.order, [...(orders.get(row.fill.order) ?? []), row])
  return [...orders]
    .map(([key, rows]) => ({ key, rows, stats: statsOf(rows) }))
    .sort(
      (a, b) => compareRate(comparable(b.stats), comparable(a.stats)) || compare(b.stats.notional, a.stats.notional),
    )
}

export type CostConclusion =
  | { kind: 'fees' }
  | { kind: 'few' }
  | { kind: 'thin' }
  | { kind: 'none' }
  | { kind: 'worst'; group: CostGroup }

/** 一句结论：样本不到 5 笔不下；够数的批次里最贵的那批，要是合计没多付就说没有。 */
export function costConclusion(section: Pick<CostSection, 'stats'>, groups: readonly CostGroup[]): CostConclusion {
  if (!section.stats.feesComplete) return { kind: 'fees' }
  if (section.stats.count < MIN_SAMPLE) return { kind: 'few' }
  const [top] = groups
  if (!top?.enough || top.stats.costBps === null) return { kind: 'thin' }
  return dec(top.stats.costBps).gt(0) ? { kind: 'worst', group: top } : { kind: 'none' }
}
