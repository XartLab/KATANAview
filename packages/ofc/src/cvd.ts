// cvd.ts —— Cumulative Volume Delta（PRD cvd-indicator.md v2 / ATAS Cumulative Delta，CERE-339）。
//
// 三个纯函数，全部不依赖 canvas：
//   computeCvd           累计曲线：CVD[i] = Σ delta[段起..i]；reset 模式决定"段"从哪里重新从 0 累计
//                        （never = 永不 / session = 相邻 bar 时间差 ≥ sessionGapSec / daily = 跨 UTC 日界）；
//                        reliable 标记沿用 v1（Flowsurface 附加，默认不画）：连续 reliableMin（默认 2）个非零
//                        delta bar 之后的段视为可靠，一旦可靠就保持（零 delta bar 不打断），新段重新计数。
//                        对齐 PRD 示例：delta +100 −50 +200 +0 +300 +0 +100 → ✗ ✗ ✓ ✓ ✓ ✓ ✓。
//   computeCvdCandles    ATAS "delta candles"：每根 bar 一根累计 delta 的 OHLC——open = 上一根 close（段起为 0），
//                        close = open + bar.delta，high/low 来自 bar 内逐档累计的走势（档位按价格顺序走：
//                        阳 bar 从低到高、阴 bar 从高到低，是没有逐笔数据时对"bar 内 delta 路径"的确定性近似）。
//   detectCvdDivergences 四种背离（cvd-indicator.md §2）：价格摆动高/低点（±swing 根内严格极值）两两相邻比较，
//                        CVD 摆动点取同窗口内的 CVD 极值：
//                          Regular Bearish  价格更高高点、CVD 更低高点
//                          Hidden Bearish   价格更低高点、CVD 更高高点
//                          Regular Bullish  价格更低低点、CVD 更高低点
//                          Hidden Bullish   价格更高低点、CVD 更低低点
//                        两点相距 ≤ lookback 根，且中间不能跨累计重置（不同段的 CVD 不可比）。

import type { FootprintBar } from './types'

/** ATAS Cumulative Delta 的累计重置模式 */
export type CvdResetMode = 'never' | 'session' | 'daily'
/** CVD 曲线画法（cvd-indicator.md §2） */
export type CvdStyle = 'line' | 'candles' | 'bars'
/** CVD 数据源（cvd-indicator.md §2）；宿主尚无 spot 流时 spot / both 均降级为 futures（面板标签注明） */
export type CvdSource = 'futures' | 'spot' | 'both'

export type CvdOptions = {
  /** 累计重置模式，默认 never */
  reset?: CvdResetMode
  /** 可靠段所需连续非零 delta bar 数，默认 2 */
  reliableMin?: number
  /** session 模式：相邻 bar 时间差 ≥ 此秒数即新 session（默认 4h——A 股午休 1.5h 不断、隔夜断；
   *  7×24 的加密盘永不触发，等价于 never） */
  sessionGapSec?: number
  /** daily 模式：日界相对 UTC 00:00 的偏移秒数（默认 0） */
  dayOffsetSec?: number
}

export const DEFAULT_CVD_OPTIONS: Required<CvdOptions> = {
  reset: 'never',
  reliableMin: 2,
  sessionGapSec: 4 * 3600,
  dayOffsetSec: 0,
}

export type CvdPoint = {
  /** 截至本 bar 的累计 delta（本段内） */
  cvd: number
  /** 本 bar 的 delta（ask − bid） */
  delta: number
  /** 本 bar 的 Delta%：delta / totalVolume × 100（ATAS Delta% 行；总量 0 时为 0） */
  deltaPct: number
  /** 本 bar 所在的 CVD 段是否可靠 */
  reliable: boolean
  /** 本 bar 是否是新累计段的第一根（reset 模式触发；never 模式恒 false；首根恒 false） */
  reset: boolean
}

/** 兼容 v1 的位置参数：computeCvd(bars, reliableMin) */
export function resolveCvdOptions(opts?: number | CvdOptions): Required<CvdOptions> {
  if (typeof opts === 'number') return { ...DEFAULT_CVD_OPTIONS, reliableMin: opts }
  return { ...DEFAULT_CVD_OPTIONS, ...(opts ?? {}) }
}

/** 相邻两根 bar 之间是否发生累计重置（reset 模式的唯一判定点，computeCvd / computeCvdCandles 共用） */
export function isCvdReset(prev: FootprintBar, cur: FootprintBar, o: Required<CvdOptions>): boolean {
  if (o.reset === 'session') return cur.time - prev.time >= o.sessionGapSec
  if (o.reset === 'daily') {
    const day = (t: number) => Math.floor((t - o.dayOffsetSec) / 86400)
    return day(cur.time) !== day(prev.time)
  }
  return false
}

export function computeCvd(bars: readonly FootprintBar[], opts?: number | CvdOptions): CvdPoint[] {
  const o = resolveCvdOptions(opts)
  const out: CvdPoint[] = new Array(bars.length)
  let cum = 0
  let run = 0
  let seen = false
  const need = Math.max(1, Math.round(o.reliableMin))
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const reset = i > 0 && isCvdReset(bars[i - 1], b, o)
    if (reset) {
      cum = 0
      run = 0
      seen = false
    }
    const d = b.delta
    cum += d
    let reliable = seen
    if (!seen) {
      run = d !== 0 ? run + 1 : 0
      if (run >= need) seen = true
      reliable = false
    }
    const deltaPct = b.totalVolume > 0 ? (d / b.totalVolume) * 100 : 0
    out[i] = { cvd: cum, delta: d, deltaPct, reliable, reset }
  }
  return out
}

/** 累计 delta 的 bar 级 OHLC（ATAS delta candles） */
export type CvdCandle = {
  open: number
  high: number
  low: number
  close: number
  /** 本 bar 的 delta（= close − open） */
  delta: number
  /** 同 CvdPoint.reset */
  reset: boolean
}

export function computeCvdCandles(bars: readonly FootprintBar[], opts?: number | CvdOptions): CvdCandle[] {
  const o = resolveCvdOptions(opts)
  const out: CvdCandle[] = new Array(bars.length)
  let prevClose = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const reset = i > 0 && isCvdReset(bars[i - 1], b, o)
    if (reset) prevClose = 0
    const open = prevClose
    // bar 内逐档累计：阳 bar 从低到高、阴 bar 从高到低（价格顺序 = 无逐笔数据时的确定性路径近似）
    const dir = b.close >= b.open ? 1 : -1
    const levels = b.levels.slice().sort((p, q) => dir * (p.price - q.price))
    let run = open
    let high = open
    let low = open
    for (const l of levels) {
      run += l.askVolume - l.bidVolume
      if (run > high) high = run
      if (run < low) low = run
    }
    // close 以 bar.delta 为准（与 computeCvd 同源）；档位与 bar.delta 不一致时 high/low 至少包住 close
    const close = open + b.delta
    if (close > high) high = close
    if (close < low) low = close
    out[i] = { open, high, low, close, delta: b.delta, reset }
    prevClose = close
  }
  return out
}

export type CvdDivergenceKind = 'regularBull' | 'regularBear' | 'hiddenBull' | 'hiddenBear'
/** 背离大类（设置项 divergenceKinds：regular / hidden） */
export type CvdDivergenceClass = 'regular' | 'hidden'
/** 设置抽屉单选值：regular / hidden / both */
export type CvdDivergenceFilter = CvdDivergenceClass | 'both'

export type CvdDivergence = {
  kind: CvdDivergenceKind
  side: 'bull' | 'bear'
  /** 两个摆动点的 bar 下标（全局，from < to） */
  fromIdx: number
  toIdx: number
  /** 两个摆动点的价格（高点用 high、低点用 low） */
  fromPrice: number
  toPrice: number
  /** 两个摆动点对应的 CVD 摆动值（±swing 窗口内的 CVD 极值） */
  fromCvd: number
  toCvd: number
}

export type CvdDivergenceOptions = {
  /** 两个摆动点的最大 bar 间距，默认 20 */
  lookback?: number
  /** 检测哪些大类，默认只 regular */
  kinds?: readonly CvdDivergenceClass[]
  /** 摆动点判定半窗（左右各 swing 根内严格极值），默认 2 */
  swing?: number
}

export const DEFAULT_CVD_DIVERGENCE_OPTIONS: Required<CvdDivergenceOptions> = {
  lookback: 20,
  kinds: ['regular'],
  swing: 2,
}

/** 设置抽屉单选值 → 检测大类数组 */
export function cvdDivergenceClasses(filter: CvdDivergenceFilter): CvdDivergenceClass[] {
  return filter === 'both' ? ['regular', 'hidden'] : [filter]
}

export function detectCvdDivergences(
  bars: readonly FootprintBar[],
  cvd: readonly CvdPoint[],
  opts?: CvdDivergenceOptions,
): CvdDivergence[] {
  const lookback = Math.max(2, Math.round(opts?.lookback ?? DEFAULT_CVD_DIVERGENCE_OPTIONS.lookback))
  const swing = Math.max(1, Math.round(opts?.swing ?? DEFAULT_CVD_DIVERGENCE_OPTIONS.swing))
  const kinds = new Set<CvdDivergenceClass>(opts?.kinds ?? DEFAULT_CVD_DIVERGENCE_OPTIONS.kinds)
  const n = Math.min(bars.length, cvd.length)
  const out: CvdDivergence[] = []
  if (n < 2 * swing + 2 || kinds.size === 0) return out

  // 价格摆动点：±swing 根内严格极值（平高/平低不算）
  const highs: number[] = []
  const lows: number[] = []
  for (let i = swing; i < n - swing; i++) {
    let isHigh = true
    let isLow = true
    for (let j = i - swing; j <= i + swing; j++) {
      if (j === i) continue
      if (bars[j].high >= bars[i].high) isHigh = false
      if (bars[j].low <= bars[i].low) isLow = false
      if (!isHigh && !isLow) break
    }
    if (isHigh) highs.push(i)
    if (isLow) lows.push(i)
  }
  const cvdExtremum = (i: number, max: boolean) => {
    let v = cvd[i].cvd
    for (let j = Math.max(0, i - swing); j <= Math.min(n - 1, i + swing); j++) {
      const c = cvd[j].cvd
      if (max ? c > v : c < v) v = c
    }
    return v
  }
  const crossesReset = (a: number, b: number) => {
    for (let j = a + 1; j <= b; j++) if (cvd[j].reset) return true
    return false
  }

  for (let k = 1; k < highs.length; k++) {
    const a = highs[k - 1]
    const b = highs[k]
    if (b - a > lookback || crossesReset(a, b)) continue
    const pa = bars[a].high
    const pb = bars[b].high
    const ca = cvdExtremum(a, true)
    const cb = cvdExtremum(b, true)
    if (pb > pa && cb < ca && kinds.has('regular')) {
      out.push({ kind: 'regularBear', side: 'bear', fromIdx: a, toIdx: b, fromPrice: pa, toPrice: pb, fromCvd: ca, toCvd: cb })
    } else if (pb < pa && cb > ca && kinds.has('hidden')) {
      out.push({ kind: 'hiddenBear', side: 'bear', fromIdx: a, toIdx: b, fromPrice: pa, toPrice: pb, fromCvd: ca, toCvd: cb })
    }
  }
  for (let k = 1; k < lows.length; k++) {
    const a = lows[k - 1]
    const b = lows[k]
    if (b - a > lookback || crossesReset(a, b)) continue
    const pa = bars[a].low
    const pb = bars[b].low
    const ca = cvdExtremum(a, false)
    const cb = cvdExtremum(b, false)
    if (pb < pa && cb > ca && kinds.has('regular')) {
      out.push({ kind: 'regularBull', side: 'bull', fromIdx: a, toIdx: b, fromPrice: pa, toPrice: pb, fromCvd: ca, toCvd: cb })
    } else if (pb > pa && cb < ca && kinds.has('hidden')) {
      out.push({ kind: 'hiddenBull', side: 'bull', fromIdx: a, toIdx: b, fromPrice: pa, toPrice: pb, fromCvd: ca, toCvd: cb })
    }
  }
  out.sort((p, q) => p.toIdx - q.toIdx || p.fromIdx - q.fromIdx)
  return out
}
