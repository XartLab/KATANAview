// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  sumFees,
  ZERO,
  type ArrivalBasis,
  type Dec,
  type Fee,
  type InstrumentKind,
} from '@katanaview/ledger'

// 同类订单哪批更贵（#1992）。纯函数：输入是已核对过的逐笔成交，输出按基准类型和计价币分开的汇总与分组。
// 口径：买 +1、卖 −1；滑点基点 = 方向 ×（成交价 − 基准价）÷ 基准价 × 10000，正数是多付；
// 汇总按基准名义金额（数量 × 合约面值 × 基准价）加权，也就是「滑点金额合计 ÷ 名义金额合计」。
// 缺基准、缺合约规格、币本位合约的成交不进汇总，只计数并写原因，不猜价、不用默认乘数。
// 手续费只和计价币相同的相加，异币分列；资金费不在成交里，不并入。

export type Dimension = 'venue' | 'side' | 'size' | 'hour'
export type SkipReason = 'no_benchmark' | 'no_spec' | 'inverse'

/** 少于这么多笔不下结论。 */
export const MIN_SAMPLE = 5

export type CostFill = {
  key: string
  /** 订单身份，调用方保证同号不同合约不同值。 */
  order: string
  instrument: string
  side: 'buy' | 'sell'
  time: number | null
  qty: string
  price: string
  fees: readonly Fee[]
  /** 到达价的基准：基准价、种类、取价时刻与报价自己的时间戳；缺基准是 null。 */
  bench: { price: string; basis: ArrivalBasis; time: number; dataTime: number | null } | null
  /** 缺合约规格是 null：不用默认乘数。 */
  spec: { kind: InstrumentKind; contractSize: string; quote: string } | null
}

export type PricedFill = {
  fill: CostFill
  basis: ArrivalBasis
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
  /** 同计价币的手续费，返佣为负。 */
  fee: string
  otherFees: Fee[]
  /** 滑点加同币手续费。 */
  cost: string
  costBps: string
}

export type CostSection = { basis: ArrivalBasis; currency: string; rows: PricedFill[]; stats: CostStats }

export type CostReport = {
  total: number
  usable: number
  skipped: Record<SkipReason, number>
  /** 不能算的那些成交各自带的手续费，没并入任何合计。 */
  skippedFees: Fee[]
  truncated: boolean
  sections: CostSection[]
}

const compare = (a: string, b: string) => dec(a).comparedTo(b) ?? 0
const BASIS_ORDER: ArrivalBasis[] = ['mid', 'last', 'mark']
const bpsOf = (amount: Dec, notional: Dec) =>
  notional.isZero() ? ZERO : amount.div(notional).times(10_000).decimalPlaces(4)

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
  return {
    count: rows.length,
    orders: new Set(rows.map((row) => row.fill.order)).size,
    notional: canon(notional),
    slippage: canon(slippage),
    bps: canon(bpsOf(slippage, notional)),
    fee: canon(fee),
    otherFees: sumFees(others),
    cost: canon(cost),
    costBps: canon(bpsOf(cost, notional)),
  }
}

function price(fill: CostFill): PricedFill | SkipReason {
  const { bench, spec } = fill
  if (!bench) return 'no_benchmark'
  if (!spec) return 'no_spec'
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
  for (const item of fill.fees) {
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

export function costReport(fills: readonly CostFill[], options: { truncated?: boolean } = {}): CostReport {
  const skipped: Record<SkipReason, number> = { no_benchmark: 0, no_spec: 0, inverse: 0 }
  const skippedFees: Fee[] = []
  const buckets = new Map<string, PricedFill[]>()
  for (const fill of fills) {
    const priced = price(fill)
    if (typeof priced === 'string') {
      skipped[priced] += 1
      skippedFees.push(...fill.fees)
      continue
    }
    const key = `${priced.basis}\u0000${priced.currency}`
    buckets.set(key, [...(buckets.get(key) ?? []), priced])
  }
  const sections = [...buckets.values()].map((rows) => {
    const totals = new Map<string, Dec>()
    for (const row of rows) totals.set(row.fill.order, (totals.get(row.fill.order) ?? ZERO).plus(row.notional))
    const sized = rows.map((row) => ({ ...row, orderNotional: canon(totals.get(row.fill.order) ?? ZERO) }))
    return { basis: sized[0].basis, currency: sized[0].currency, rows: sized, stats: statsOf(sized) }
  })
  sections.sort((a, b) => b.rows.length - a.rows.length || BASIS_ORDER.indexOf(a.basis) - BASIS_ORDER.indexOf(b.basis))
  return {
    total: fills.length,
    usable: fills.length - skipped.no_benchmark - skipped.no_spec - skipped.inverse,
    skipped,
    skippedFees: sumFees(skippedFees),
    truncated: options.truncated ?? false,
    sections,
  }
}

// ---- 分组 ----

export type SizeBucket = '<1k' | '1k-10k' | '10k-100k' | '>100k'
export type HourBucket = '00-06' | '06-12' | '12-18' | '18-24' | 'none'

const sizeOf = (notional: string): SizeBucket => {
  const value = dec(notional)
  if (value.lt(1_000)) return '<1k'
  if (value.lt(10_000)) return '1k-10k'
  return value.lt(100_000) ? '10k-100k' : '>100k'
}

/** 某个时区里的钟点，0–23。 */
export function hourIn(timeZone: string): (ms: number) => number {
  const format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone })
  return (ms) => Number(format.format(ms))
}

const hourBucket = (time: number | null, hourOf: (ms: number) => number): HourBucket => {
  if (time === null) return 'none'
  const start = Math.floor(hourOf(time) / 6) * 6
  return `${String(start).padStart(2, '0')}-${String(start + 6).padStart(2, '0')}` as HourBucket
}

const venueOf = (instrument: string) => instrument.split('.').at(-1) ?? instrument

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
  const order: Dimension[] = ['venue', 'side', 'size', 'hour']
  const used = order.filter((dimension) => dimensions.includes(dimension))
  const groups = new Map<string, { labels: Partial<Record<Dimension, string>>; rows: PricedFill[] }>()
  for (const row of rows) {
    const labels: Partial<Record<Dimension, string>> = {}
    for (const dimension of used)
      labels[dimension] =
        dimension === 'venue'
          ? venueOf(row.fill.instrument)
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
        Number(b.enough) - Number(a.enough) ||
        compare(b.stats.costBps, a.stats.costBps) ||
        compare(b.stats.notional, a.stats.notional) ||
        a.key.localeCompare(b.key),
    )
}

export type CostOrder = { key: string; rows: PricedFill[]; stats: CostStats }

/** 一批里的订单，贵的在前。 */
export function groupOrders(group: Pick<CostGroup, 'rows'>): CostOrder[] {
  const orders = new Map<string, PricedFill[]>()
  for (const row of group.rows) orders.set(row.fill.order, [...(orders.get(row.fill.order) ?? []), row])
  return [...orders]
    .map(([key, rows]) => ({ key, rows, stats: statsOf(rows) }))
    .sort((a, b) => compare(b.stats.costBps, a.stats.costBps) || compare(b.stats.notional, a.stats.notional))
}

export type CostConclusion = { kind: 'few' } | { kind: 'thin' } | { kind: 'none' } | { kind: 'worst'; group: CostGroup }

/** 一句结论：样本不到 5 笔不下；够数的批次里最贵的那批，要是合计没多付就说没有。 */
export function costConclusion(section: Pick<CostSection, 'stats'>, groups: readonly CostGroup[]): CostConclusion {
  if (section.stats.count < MIN_SAMPLE) return { kind: 'few' }
  const [top] = groups
  if (!top?.enough) return { kind: 'thin' }
  return dec(top.stats.costBps).gt(0) ? { kind: 'worst', group: top } : { kind: 'none' }
}
