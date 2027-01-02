// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel } from '@katanaview/chart'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { formatHourMinute } from '../../time/format'
import type { DisplayZone } from '../../time/zone'
import { groupSide } from '../kit/toolbar/grouping'
import { formatQuantity, type QuantityUnits } from '@katana-ui/react/quant/format'

// 订单簿 Delta（OpenMarket Order Book Delta）的模型：一段时间里每个价位的挂单是多了还是少了。
// 功能读自 OpenMarket 用户指南，版式与直方图读自指南里的演示视频（2026-10-08，逐帧看的）。
// - 每个价位一根柱：现在的整本减去时段起点那一本（#37 决定 1）。买卖两侧合在一起算：同一时刻一个价位只会在一侧有单。
// - 时段按周期分格（1 小时是 5 分钟一格、12 根，最后一根写 now）。格界按格长对齐（UTC，跟 K 线一样），
//   不随打开的时刻漂；时段从第一格的格初算起，最后一格是还没走完的这一格，所以「1 小时」实际是 55–60 分钟。
// - 点开一个价位的直方图：每一格是格末减格初（最后一格是现在减格初），所有格加起来正好是那根柱。
//   格里加了又撤的互相抵掉：盘口历史本来就是按格界采样的（OpenMarket 的热力图接口也是按分辨率采样）。
// 价位一律用「第几档」（合并后的档位序号）算：档位 × 档宽 = 价格，免得浮点数对不齐。

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟市场深度一样）。 */
export const bookDeltaViews = new Map<string, { center(): void }>()

export type DeltaPeriod = '5m' | '1h' | '4h' | '12h' | '1d'

/** 照 OpenMarket Delta 设置，2026-12-22 核对，含 5 分钟。 */
export const PERIODS: readonly (readonly [DeltaPeriod, MessageDescriptor])[] = [
  ['5m', msg`5 分钟`],
  ['1h', msg`1 小时`],
  ['4h', msg`4 小时`],
  ['12h', msg({ message: '12 小时', context: 'period' })],
  ['1d', msg`1 天`],
]

const PERIOD_MS: Record<DeltaPeriod, number> = {
  '5m': 300_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
}

/** #2983，2026-12-22 核对 OpenMarket 公开 worker-impl 的 getGranularIntervalsForPrice。 */
export const BUCKETS = 12
export const bucketCount = (period: DeltaPeriod) => (period === '5m' ? 5 : period === '4h' ? 8 : BUCKETS)

/** 时段的格：start 是第一格的格初，step 是格长（毫秒）；第 i 格的格初是 start + i × step，最后一格走到现在。 */
export type DeltaWindow = { start: number; step: number }

export function deltaWindow(period: DeltaPeriod, now: number): DeltaWindow {
  const count = bucketCount(period)
  const step = PERIOD_MS[period] / count
  return { start: Math.floor(now / step) * step - (count - 1) * step, step }
}

/** 向数据源要历史时每侧最多几档：OpenMarket 热力图接口 maxDepth 的默认值。 */
const MAX_DEPTH = 3500
const MIN_DEPTH = 50
/** 每侧要覆盖到离价格多远：真盘口里更远的挂单很少动，也翻不到那里。 */
const DEPTH_REACH = 0.05

/** 每侧要几档（每档宽 width）：覆盖价格上下 5%，不知道价格时按 400 档（跟模拟市场不给 depth 时一样）。 */
export function historyDepth(price: number | null, width: number): number {
  if (!price || price <= 0 || !(width > 0)) return 400
  return Math.min(MAX_DEPTH, Math.max(MIN_DEPTH, Math.ceil((price * DEPTH_REACH) / width)))
}

/** 档位 → 量（币）。 */
export type Levels = Map<number, number>

/**
 * 一本盘口：档位 → 量，加上它覆盖到的最低、最高档位。数据源每侧只给离最优价若干档，范围外挂了多少不知道；
 * 两本比的时候只比两本都覆盖到的价位，不然一本截得浅、一本截得深，深的那本远处就凭空「增加」或「减少」了
 * （模拟盘口每侧只铺到最优价外 4000 个价位，价格一小时走远了就是这样）。
 */
export type Book = { levels: Levels; low: number; high: number }

function toBook(levels: Levels): Book | null {
  if (levels.size === 0) return null
  let low = Infinity
  let high = -Infinity
  for (const index of levels.keys()) {
    low = Math.min(low, index)
    high = Math.max(high, index)
  }
  return { levels, low, high }
}

/**
 * 盘口历史的一本（数据源已按档宽合并：买盘的价是桶的下沿、卖盘的是上沿，都正好是档位 × 档宽）。
 * 两侧都空是数据源那一刻没有记录（datafeed.ts 的约定），返回 null，不当成空盘口。
 */
export function snapshotBook(bids: readonly DepthLevel[], asks: readonly DepthLevel[], width: number): Book | null {
  const levels: Levels = new Map()
  for (const side of [bids, asks]) {
    for (const { price, amount } of side) {
      const index = Math.round(price / width)
      levels.set(index, (levels.get(index) ?? 0) + amount)
    }
  }
  return toBook(levels)
}

/** 实时整本（价格 → 量）按档合并：买盘往下归、卖盘往上归，跟盘口历史一样（kit/grouping.ts）。还没有盘口是 null。 */
export function liveBook(
  bids: ReadonlyMap<number, number>,
  asks: ReadonlyMap<number, number>,
  tick: number,
  step: number,
): Book | null {
  const levels = groupSide(bids, tick, step, 'bid')
  for (const [index, amount] of groupSide(asks, tick, step, 'ask')) levels.set(index, (levels.get(index) ?? 0) + amount)
  return toBook(levels)
}

/**
 * 一个档位从 before 到 after 变了多少（币）；两本有一本没有、或者这一档不在两本都覆盖到的范围里，是 null（不知道）。
 * 两本按不同的顺序合并时，没变的档位会差出浮点误差，这里抹成 0。
 */
export function levelChange(before: Book | null, after: Book | null, index: number): number | null {
  if (!before || !after || index < Math.max(before.low, after.low) || index > Math.min(before.high, after.high))
    return null
  const from = before.levels.get(index) ?? 0
  const to = after.levels.get(index) ?? 0
  const change = to - from
  return Math.abs(change) <= 1e-9 * Math.max(1, from, to) ? 0 : change
}

/** 按数量单位：币照写，美元按这一档的价格折算。 */
export const inUnits = (amount: number, price: number, units: QuantityUnits) =>
  units === 'usd' ? amount * price : amount

/** 只扫两本出现过的价位，避免稀疏盘口把每一个空跳都走一遍。减少包括撤单与成交。 */
export function deltaTotals(start: Book | null, now: Book | null, width: number, units: QuantityUnits) {
  if (!start || !now || start.low > now.high || now.low > start.high) return null
  let added = 0
  let removed = 0
  const include = (index: number) => {
    const change = levelChange(start, now, index)
    if (!change) return
    const amount = inUnits(change, index * width, units)
    if (amount > 0) added += amount
    else removed -= amount
  }
  for (const index of now.levels.keys()) include(index)
  for (const index of start.levels.keys()) if (!now.levels.has(index)) include(index)
  return { added, removed }
}

export type DeltaRow = {
  /** 档位；价格 = index × 档宽。 */
  index: number
  price: number
  /** 时段里的净变化（按数量单位）；没变、不知道是 null。 */
  value: number | null
  /** 两本都覆盖到这一档：false 时不知道它变没变（价格写淡一点，跟「没变」分开）。 */
  known: boolean
  /** 买一所在的那一行。 */
  best: boolean
}

/** OpenMarket 的 Delta 只比较两个时点都有量的档。两端可能是截断档，在比较前丢弃。
 * 5 分钟限现价上下各 5%，空档由显示窗口按需绘制。出处同 bucketCount，computeDeltasBetweenSnapshots。 */
export function sharedDelta(
  start: Book | null,
  now: Book | null,
  width: number,
  units: QuantityUnits,
  period: DeltaPeriod,
  price: number | null,
) {
  const rows: DeltaRow[] = []
  const totals = { added: 0, removed: 0 }
  let peak = 0
  if (!start || !now) return { rows, totals, peak, empty: 'no-baseline' as const }
  const shared = [...start.levels.keys()].filter((index) => now.levels.has(index)).sort((a, b) => b - a)
  if (!shared.length) return { rows, totals, peak, empty: 'no-baseline' as const }
  const current = price ?? shared[Math.floor(shared.length / 2)] * width
  const best = Math.floor(current / width + (Number.EPSILON * current) / width)
  const indices = shared.length > 2 ? shared.slice(1, -1) : shared
  for (const index of indices) {
    const level = index * width
    if (period === '5m' && (level < current * (1 - DEPTH_REACH) || level > current * (1 + DEPTH_REACH))) continue
    const before = start.levels.get(index)!
    const after = now.levels.get(index)!
    if (Math.abs(after - before) <= Math.max(before, after) * 1e-9) continue
    const value = inUnits(after - before, level, units)
    peak = Math.max(peak, Math.abs(value))
    if (value > 0) totals.added += value
    else totals.removed -= value
    rows.push({ index, price: level, value, known: true, best: index === best })
  }
  return { rows, totals, peak, empty: rows.length ? null : ('unchanged' as const) }
}

export type DeltaRowsInput = {
  now: Book | null
  start: Book | null
  /** 最上面一行的档位；往下一行减一。 */
  top: number
  count: number
  /** 档宽（价格）。 */
  width: number
  units: QuantityUnits
  best: number | null
}

/** 从最上面一行往下 count 行。没变的价位也出一行（只写价格），跟市场深度一样是连续的价梯。 */
export function deltaRows({ now, start, top, count, width, units, best }: DeltaRowsInput): DeltaRow[] {
  const rows: DeltaRow[] = []
  for (let offset = 0; offset < count; offset += 1) {
    const index = top - offset
    const price = index * width
    const change = levelChange(start, now, index)
    rows.push({
      index,
      price,
      value: change ? inUnits(change, price, units) : null,
      known: change !== null,
      best: index === best,
    })
  }
  return rows
}

/** 一个档位逐格的变化（币）：snapshots 是各格格初的那一本，最后一格到 now。加起来等于整段的净变化；不知道的格是 null。 */
export function histogram(snapshots: readonly (Book | null)[], now: Book | null, index: number): (number | null)[] {
  return snapshots.map((snapshot, i) => levelChange(snapshot, i + 1 < snapshots.length ? snapshots[i + 1] : now, index))
}

/** 变化量的写法：照 OpenMarket 带正负号（+140.07 / -89.83），数字本身跟其他面板的数量一样写（@katana-ui/react/quant/format）。 */
export const formatChange = (value: number, units: QuantityUnits) =>
  `${value > 0 ? '+' : ''}${formatQuantity(value, units)}`

/** 直方图下面的时刻：格初按显示时区的 HH:MM；最后一格写 nowLabel（OpenMarket 写 now；文字由主线程按界面语言给，Worker 里不翻译）。 */
export function bucketLabel(start: number, last: boolean, nowLabel: string, zone?: DisplayZone): string {
  return last ? nowLabel : formatHourMinute(start, zone)
}
