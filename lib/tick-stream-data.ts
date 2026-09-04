// tick-stream-data —— Tick Stream 面板的数据层（Phase 2.2，clean-room 自写）
//
// 有界微盘热图行聚合：复用 @katana/ofc 的 HeatmapRingBuffer/addLevel 语义，容量固定，
// 「零无界累积」由环形缓冲本身保证（push 永不扩容，size ≤ capacity 恒真），与
// liquidity-heatmap / 引擎热力层共用同一份实现，不造第二套累加逻辑。
// 另含从 prints 窗口汇总 VWAP 的纯函数，以及「最新在前」有界逐笔缓冲合并。
//
// 本模块纯数据、无颜色、无 React；涨跌色铁律由面板层用 value-up/value-down 类消费。

import {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  type HeatColumn,
  type HeatmapRingStats,
  type IntensityMode,
} from './heatmap-ring-buffer'
import { alignToTick } from './orderflow-data'
import type { TradePrint } from './orderflow-data'

/** 微盘热图的一行：时间(所属列 ts) × 价格(对齐 tick 网格) × 买/卖挂单量 */
export type MicroHeatRow = {
  price: number
  bid: number
  ask: number
}

/** 微盘热图的一列（一次盘口快照物化的只读视图） */
export type MicroHeatColumn = {
  /** 快照时间戳（ms） */
  ts: number
  /** 该列锚定价格（lastPrice），渲染时作为现价线/价格轴基准 */
  lastPrice: number
  /** 价格降序的非零档位行 */
  rows: MicroHeatRow[]
  /** 本列买盘挂单量合计 */
  bidTotal: number
  /** 本列卖盘挂单量合计 */
  askTotal: number
  /** 本列 max(bid, ask) 峰值——归一化分母输入 */
  colMax: number
}

/** HeatColumn(Map<price,HeatLevel>) → 价格降序的 MicroHeatRow[] 只读视图 */
function materialize(col: HeatColumn): MicroHeatColumn {
  let bidTotal = 0
  let askTotal = 0
  const rows: MicroHeatRow[] = []
  col.levels.forEach((lv, price) => {
    bidTotal += lv.bid
    askTotal += lv.ask
    rows.push({ price, bid: lv.bid, ask: lv.ask })
  })
  rows.sort((a, b) => b.price - a.price)
  return { ts: col.ts, lastPrice: col.lastPrice, rows, bidTotal, askTotal, colMax: col.colMax }
}

/**
 * 有界微盘热图：固定容量环形存储，push 永不扩容；`at/newest/forEach` 按需物化为
 * {time, price, bid, ask} 行视图。`scale/normalize` 复用 IntensityScaler 做强度归一化。
 */
export class MicroHeatmap {
  private buf: HeatmapRingBuffer
  private scaler: IntensityScaler

  constructor(capacity: number) {
    this.buf = new HeatmapRingBuffer(capacity)
    this.scaler = new IntensityScaler(Math.max(1, Math.floor(capacity)))
  }

  get size(): number {
    return this.buf.size
  }

  get capacity(): number {
    return this.buf.capacity
  }

  /** 开一个新列（时间戳 + 锚定价格）；满员自动逐出最旧列（零无界累积）。 */
  push(ts: number, lastPrice: number): void {
    this.buf.push(ts, lastPrice)
  }

  /** 向最新一列累加一个价位（多次调用同价位合并）；无最新列时为 no-op。 */
  addLevel(price: number, bid: number, ask: number): void {
    const col = this.buf.newest()
    if (!col) return
    addLevel(col, price, bid, ask)
  }

  /** 物化第 i 列（0=最旧）；越界返回 null。 */
  at(i: number): MicroHeatColumn | null {
    const col = this.buf.at(i)
    return col ? materialize(col) : null
  }

  newest(): MicroHeatColumn | null {
    const col = this.buf.newest()
    return col ? materialize(col) : null
  }

  /** 最旧 → 最新遍历（每次物化一份只读行视图）。 */
  forEach(fn: (col: MicroHeatColumn, logicalIndex: number) => void): void {
    this.buf.forEach((col, i) => fn(materialize(col), i))
  }

  clear(): void {
    this.buf.clear()
  }

  stats(): HeatmapRingStats {
    return this.buf.stats()
  }

  /** 归一化基准（分母）：adaptive=滚动分位数（抗单面大墙），max=滚动最大值。空/全零 → 0。 */
  scale(mode: IntensityMode, percentile = 0.99): number {
    return this.scaler.scale(this.buf, mode, percentile)
  }

  /** value → [0,1] 强度（gamma 默认 0.5 平方根压缩）。 */
  normalize(value: number, scaleValue: number, gamma = 0.5): number {
    return this.scaler.normalize(value, scaleValue, gamma)
  }
}

/** 把 (price,size) 档位对齐到 tick 网格后累加进最新一列；无效档（非有限/非正）跳过。 */
export function addBookLevels(
  heat: MicroHeatmap,
  levels: readonly (readonly [number, number])[],
  side: 'bid' | 'ask',
  tick: number,
): void {
  if (!Number.isFinite(tick) || tick <= 0) return
  for (const level of levels) {
    const price = level[0]
    const size = level[1]
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size <= 0) continue
    // alignToTick 的浮点噪声（如 0.1 网格上 100.1 → 100.09999999999999）会破坏 Map 的
    // 价位键精确匹配与渲染行查找，统一抹到 8 位小数消除噪声（对全量级价格均无精度损失）。
    const p = Number(alignToTick(price, tick).toFixed(8))
    if (side === 'bid') heat.addLevel(p, size, 0)
    else heat.addLevel(p, 0, size)
  }
}

/** 从 prints 窗口汇总 VWAP（Σprice×size / Σsize）；空或总量为 0 → null。纯函数。 */
export function computeVwap(
  prints: readonly Pick<TradePrint, 'price' | 'size'>[],
): number | null {
  let priceVolume = 0
  let volume = 0
  for (const p of prints) {
    if (!Number.isFinite(p.price) || p.price <= 0 || !Number.isFinite(p.size) || p.size <= 0) continue
    priceVolume += p.price * p.size
    volume += p.size
  }
  return volume > 0 ? priceVolume / volume : null
}

/**
 * 把新到的 prints 并入「最新在前」的有界缓冲，超出 maxRows 从尾部丢最旧。纯函数。
 * 与 tape.tsx 的 `[...frame.reverse(), ...prev].slice(0, MAX_ROWS)` 同语义，收口为可测纯函数。
 */
export function pushPrintsBounded(
  prev: readonly TradePrint[],
  incoming: readonly TradePrint[],
  maxRows: number,
): TradePrint[] {
  const cap = Math.max(0, Math.floor(maxRows))
  if (incoming.length === 0) return prev.slice(0, cap)
  const next = [...incoming.slice().reverse(), ...prev]
  return next.length > cap ? next.slice(0, cap) : next
}
