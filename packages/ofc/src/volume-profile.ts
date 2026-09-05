// volume-profile.ts —— VRVP（Visible Range Volume Profile）量分布纯函数（CERE-347 重写；Phase 1.3 VRPOC 的后继）。
//
// 输入是足迹 bar（每档 bid/ask/trades），输出是按"绝对价格网格"落桶的行序列：
//  - bin 宽度 = 对齐 tick 的整数倍（≥ tick，≈ 价格区间 / binCount），bin 中心恰落在价格档上，
//    origin 锚在绝对价格（floor(lo / binSize) × binSize − binSize/2），窗口平移时同价同桶；
//  - profile type（ATAS VRVP：Volume / Delta / Bid×Ask / Trades）只改变条长权重 `value` 与着色，
//    POC / 价值区 / HVN·LVN 永远按总量（bid+ask）判定——切换类型时 POC 行不跳；
//  - 价值区 = 从 POC 出发向量大的一侧贪心扩张直到 ≥ valueAreaPct%；VAH/VAL 给出的是行的外沿价格；
//  - 三档饱和：0 普通 / 1 高量（≥ HIGH_VOLUME_RATIO × 最大量）/ 2 POC 邻近（POC 本行与上下各一行）；
//  - HVN/LVN：非空行序列上的局部极大 / 极小（POC 行不重复标 HVN；带最小/最大占比门槛过滤噪声）；
//  - 范围：visible（可见窗口）/ session（最后一根 bar 所在 UTC 交易日）/ fixed（两根 bar 时间之间）。
// 渲染在 render/layers.ts#drawVolumeProfileSidebar；缓存策略在 engine（按 range/type/窗口键）。

import type { FootprintBar } from './types'

/** ATAS VRVP profile type：Volume（总量）/ Delta（|ask−bid|，按符号着色）/ Bid×Ask（买右卖左分色）/ Trades（成交笔数） */
export type VrvpType = 'volume' | 'delta' | 'bidAsk' | 'trades'
/** 统计范围：visible = 可见窗口；session = 最后一根 bar 所在交易日（UTC 日界）；fixed = [fixedFrom, fixedTo] 两根 bar 时间之间 */
export type VrvpRange = 'visible' | 'session' | 'fixed'
/** 饱和三档：0 普通 / 1 高量 / 2 POC 邻近 */
export type VrvpTier = 0 | 1 | 2

export type VolumeBin = {
  /** bin 中心价格（对齐 tick 网格） */
  price: number
  /** 桶内总成交量（bid + ask）——POC / VA / HVN·LVN 的判定依据 */
  volume: number
  /** 主动卖（bid 列）/ 主动买（ask 列）分量 */
  bid: number
  ask: number
  /** ask − bid */
  delta: number
  /** 成交笔数（数据源未提供 trades 时为 0） */
  trades: number
  /** 当前 profile type 的条长权重：volume→volume / delta→|delta| / bidAsk→volume / trades→trades */
  value: number
  isPoc: boolean
  isVa: boolean
  tier: VrvpTier
  /** 高量节点（局部极大）/ 低量节点（局部极小） */
  hvn: boolean
  lvn: boolean
}

export type VolumeProfile = {
  type: VrvpType
  bins: VolumeBin[]
  binSize: number
  pocPrice: number
  /** 最大条长权重（= max(value)），渲染按此归一化 */
  maxVol: number
  /** 价值区上沿 / 下沿（行外沿价格）；无数据时 0 */
  vah: number
  val: number
  /** 总成交量（bid + ask） */
  totalVolume: number
}

export type VolumeProfileOptions = {
  type?: VrvpType
  /** 价值区覆盖总量百分比（1–100），默认 70 */
  valueAreaPct?: number
  /** 目标桶数（≥ 4），默认 64；实际桶数按 tick 对齐后可能更少 */
  binCount?: number
}

export const DEFAULT_BIN_COUNT = 64
export const DEFAULT_VALUE_AREA_PCT = 70
/** 高量行门槛：value ≥ 该比例 × 最大量 → tier 1 */
export const HIGH_VOLUME_RATIO = 0.5
/** HVN 至少要有最大量的这一比例（过滤零星噪声极值） */
export const HVN_MIN_RATIO = 0.3
/** LVN 至多只能有最大量的这一比例（顶部行之间的小凹陷不算 LVN） */
export const LVN_MAX_RATIO = 0.7
/** POC 金带（TapeDelta 视觉；与默认主题 pocMarker 同值，但 VRVP 不随主题漂移） */
export const VRVP_POC_GOLD = '#E4B33D'
/** session 范围的日界长度（秒）：UTC 自然日 */
export const SESSION_SECONDS = 86_400

const EMPTY: VolumeProfile = { type: 'volume', bins: [], binSize: 0, pocPrice: 0, maxVol: 0, vah: 0, val: 0, totalVolume: 0 }

export function emptyVolumeProfile(type: VrvpType = 'volume'): VolumeProfile {
  return { ...EMPTY, type, bins: [] }
}

export function clampValueAreaPct(pct: number | undefined): number {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return DEFAULT_VALUE_AREA_PCT
  return Math.min(100, Math.max(1, pct))
}

/** bar 权重（条长）按 profile type 取值 */
export function binValueOf(type: VrvpType, bin: Pick<VolumeBin, 'volume' | 'delta' | 'trades'>): number {
  switch (type) {
    case 'delta':
      return Math.abs(bin.delta)
    case 'trades':
      return bin.trades
    default:
      return bin.volume
  }
}

/** UTC 自然日的起点（秒） */
export function sessionStartOf(time: number, sessionSeconds = SESSION_SECONDS): number {
  return Math.floor(time / sessionSeconds) * sessionSeconds
}

/**
 * 价值区贪心扩张（VRVP 与 bar 级 Value Area 共用口径，CERE-331 从 buildVolumeProfile 抽出）：
 * 从 pocIdx 出发，每步并入相邻两侧中量较大的一侧（相等取上侧），直到累计 ≥ vaPct% 总量或两侧耗尽；
 * 返回闭区间下标 [lo, hi]。vol 为按价格升序排列的行量（空行按 0 参与）。
 */
export function valueAreaBounds(vol: ArrayLike<number>, pocIdx: number, vaPct: number): { lo: number; hi: number } {
  const count = vol.length
  if (count === 0) return { lo: 0, hi: 0 }
  let totalVolume = 0
  for (let i = 0; i < count; i++) totalVolume += vol[i]
  const target = totalVolume * (clampValueAreaPct(vaPct) / 100)
  let vaVol = vol[pocIdx]
  let vaLo = pocIdx
  let vaHi = pocIdx
  while (vaVol < target - 1e-9 && (vaLo > 0 || vaHi < count - 1)) {
    const up = vaHi < count - 1 ? vol[vaHi + 1] : -1
    const dn = vaLo > 0 ? vol[vaLo - 1] : -1
    if (up >= dn) {
      vaHi += 1
      vaVol += vol[vaHi]
    } else {
      vaLo -= 1
      vaVol += vol[vaLo]
    }
  }
  return { lo: vaLo, hi: vaHi }
}

export type ProfileWindow = {
  /** visible：可见窗口 [startIdx, endIdx) */
  startIdx: number
  endIdx: number
  /** fixed：两根 bar 的时间（秒，含端点，顺序无关）；二者都为 0 时退回 visible */
  fixedFrom?: number
  fixedTo?: number
}

/** 按 vrvpRange 选出参与统计的 bar（纯函数；bars 需按时间升序） */
export function selectProfileBars(bars: readonly FootprintBar[], range: VrvpRange, win: ProfileWindow): FootprintBar[] {
  if (!bars.length) return []
  if (range === 'session') {
    const start = sessionStartOf(bars[bars.length - 1].time)
    let i = bars.length - 1
    while (i > 0 && bars[i - 1].time >= start) i--
    return bars.slice(i)
  }
  if (range === 'fixed') {
    const a = win.fixedFrom ?? 0
    const b = win.fixedTo ?? 0
    if (a || b) {
      const from = Math.min(a, b)
      const to = Math.max(a, b)
      return bars.filter((bar) => bar.time >= from && bar.time <= to)
    }
  }
  return bars.slice(Math.max(0, win.startIdx), Math.max(0, win.endIdx))
}

/**
 * 构建量分布 profile（纯函数）。
 * @param bars 参与统计的足迹 bar（已按 selectProfileBars 选好）
 * @param tick 价格最小档（bin 宽度对齐到 tick 整数倍；≤0 时退回价格区间 / binCount）
 * @param opts type / valueAreaPct / binCount
 */
export function buildVolumeProfile(bars: readonly FootprintBar[], tick: number, opts: VolumeProfileOptions = {}): VolumeProfile {
  const type = opts.type ?? 'volume'
  const vaPct = clampValueAreaPct(opts.valueAreaPct)
  if (!bars.length) return emptyVolumeProfile(type)

  let lo = Infinity
  let hi = -Infinity
  for (const b of bars) {
    if (Number.isFinite(b.low) && b.low < lo) lo = b.low
    if (Number.isFinite(b.high) && b.high > hi) hi = b.high
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return emptyVolumeProfile(type)

  const n = Math.max(4, Math.round(opts.binCount ?? DEFAULT_BIN_COUNT))
  const rawSize = (hi - lo) / n
  const hasTick = Number.isFinite(tick) && tick > 0
  const binSize = hasTick ? Math.max(tick, Math.ceil(rawSize / tick - 1e-9) * tick) : rawSize || 1
  // bin 中心落在 tick 网格上：origin 往下退半格，(price − origin) / binSize 恒为 x.5，floor 对浮点噪声免疫
  const origin = Math.floor(lo / binSize + 1e-9) * binSize - binSize / 2
  const count = Math.max(1, Math.floor((hi - origin) / binSize) + 1)
  const vol = new Float64Array(count)
  const bid = new Float64Array(count)
  const ask = new Float64Array(count)
  const trades = new Float64Array(count)

  for (const b of bars) {
    for (const lv of b.levels) {
      const total = lv.bidVolume + lv.askVolume
      const tr = lv.trades ?? 0
      if (total <= 0 && tr <= 0) continue
      const idx = Math.floor((lv.price - origin) / binSize)
      if (idx < 0 || idx >= count) continue
      vol[idx] += total
      bid[idx] += lv.bidVolume
      ask[idx] += lv.askVolume
      trades[idx] += tr
    }
  }

  // POC：总量最大的桶
  let pocIdx = 0
  let pocVol = 0
  let totalVolume = 0
  for (let i = 0; i < count; i++) {
    totalVolume += vol[i]
    if (vol[i] > pocVol) {
      pocVol = vol[i]
      pocIdx = i
    }
  }
  if (pocVol === 0) return emptyVolumeProfile(type)

  // 价值区：从 POC 出发，每步并入相邻桶中量较大的一侧，直到覆盖 vaPct% 总量（valueAreaBounds，与 bar 级 VA 同口径）
  const { lo: vaLo, hi: vaHi } = valueAreaBounds(vol, pocIdx, vaPct)

  // 非空行（按价格升序）
  const rows: Array<{ i: number; value: number }> = []
  let maxVol = 0
  for (let i = 0; i < count; i++) {
    if (vol[i] === 0 && trades[i] === 0) continue
    const value = binValueOf(type, { volume: vol[i], delta: ask[i] - bid[i], trades: trades[i] })
    if (value > maxVol) maxVol = value
    rows.push({ i, value })
  }

  const bins: VolumeBin[] = rows.map(({ i, value }, k) => {
    const prev = k > 0 ? vol[rows[k - 1].i] : -1
    const next = k < rows.length - 1 ? vol[rows[k + 1].i] : -1
    const v = vol[i]
    const hasBoth = prev >= 0 && next >= 0
    const isPoc = i === pocIdx
    const hvn = hasBoth && !isPoc && v > prev && v > next && v >= pocVol * HVN_MIN_RATIO
    const lvn = hasBoth && v > 0 && v < prev && v < next && v <= pocVol * LVN_MAX_RATIO
    const tier: VrvpTier = Math.abs(i - pocIdx) <= 1 ? 2 : v >= pocVol * HIGH_VOLUME_RATIO ? 1 : 0
    return {
      price: origin + (i + 0.5) * binSize,
      volume: v,
      bid: bid[i],
      ask: ask[i],
      delta: ask[i] - bid[i],
      trades: trades[i],
      value,
      isPoc,
      isVa: i >= vaLo && i <= vaHi,
      tier,
      hvn,
      lvn,
    }
  })

  return {
    type,
    bins,
    binSize,
    pocPrice: origin + (pocIdx + 0.5) * binSize,
    maxVol,
    vah: origin + (vaHi + 1) * binSize,
    val: origin + vaLo * binSize,
    totalVolume,
  }
}
