// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 原许可证（上游 shy3130/tick-stock-panel，MIT）：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
// 算法改写自 shy3130/tick-stock-panel（TSP）的 backend/app/indicators/levels.py（MIT，Copyright (c) 2026 tick-stock-panel contributors，
// commit a8d1ae5，2026-12-01 读）：成交密集区（筹码分布）、枢轴点、前高前低、布林带、三条 Keltner、ATR 波动带、缺口、斐波那契、整数关口，
// 以及相近价位的合并（_aggregate_levels）。照 Python 一行一行改成 TS：阈值、窗口、取舍的次序都跟原版一样；金样例见 key-levels.test.ts，
// 用 TSP 的 Python 在同一组日 K 上跑出期望值，逐项对上（价位按分取整）。不同之处只有下面几条（都不改数）：
// - 原版吃 polars 的表，表里的 ma20 / ma60 / boll / atr_14 / turnover_rate 是它的指标管线预先算好的列；这里从日 K 现算，口径照它的 pipeline.py：
//   均线是简单均线，布林的标准差是样本标准差（polars 的 rolling_std 默认 ddof=1），ATR 是 TR 的指数平滑（alpha = 1/14、adjust=False，
//   第一根取 TR 本身，就是 moving-averages.ts 的 ema(tr, 27)），TR 的第一根（没有前收）取 high − low。
// - 日 K 没有换手率时（我们的数据源现在不给，换手率要流通股本），成交密集区退化成纯累加不衰减：这正是原版没有 turnover_rate 列时的写法。
//   有换手率（options.turnover，百分数，跟日 K 对齐）就照原版按换手率衰减。
// - 取整：原版 round(x, 2) 是银行家舍入；这里 roundHalfEven 照它，precision 可以改（ETF 的最小价位 0.001 不该取到分），默认 2 位跟原版一样。
// - 原版 compute_levels 里 try / except 吞掉异常返回空；这里不吞，价位函数对坏数据的防御只有原版里的 _ok（有限的正数）。
// - 每个价位多带一个稳定的 id 与英文 label（原版只有中文 label），界面按 id 取当前语言的文字。
// 价位分组的开关、同价合并、标签稀疏的做法参考 TSP 的 frontend 的 analysis-chart-model.ts（MIT，同一提交）；怎么画见 key-level-studies.ts。

import type { Bar } from '../model/types'
import { ema, sma, stdev } from './moving-averages'

/** 价位分组，次序同 TSP 的 LEVEL_TYPES：成交密集区、枢轴点、前高前低、布林带、三档 Keltner、ATR 波动通道、缺口、斐波那契、整数关口。 */
export const KEY_LEVEL_GROUPS = [
  'sr',
  'pivot',
  'extreme',
  'boll',
  'keltner_s',
  'keltner_m',
  'keltner_l',
  'atr_stop',
  'gap',
  'fib',
  'round',
] as const
export type KeyLevelGroup = (typeof KEY_LEVEL_GROUPS)[number]

export type KeyLevelSide = 'resistance' | 'support' | 'neutral'
export type KeyLevelStrength = 'strong' | 'medium' | 'weak'

export type KeyLevel = {
  group: KeyLevelGroup
  /** 稳定的种类码（poc、node、P、R1、S3、high60、low250、swing-high、swing-low、boll-upper、keltner-lower、atr+2、gap-up、fib23.6、round…）：界面按它取各语言的名字。 */
  id: string
  /** 英文名；原版的中文名按 id 对应（见测试里的 tspLabel）。 */
  label: string
  value: number
  /** 相对最后一根收盘：高于收盘 0.1% 是压力，低于 0.1% 是支撑，之间是中性。 */
  side: KeyLevelSide
  strength: KeyLevelStrength
  /** 档位（只有枢轴点有）：0 = P，1 = R1 / S1，2 = R2 / S2，3 = R3 / S3。 */
  rank?: number
}

export type KeyLevels = Record<KeyLevelGroup, KeyLevel[]>

export type KeyLevelOptions = {
  /** 每根日 K 的换手率（百分数，1.23 是 1.23%），跟 bars 一一对应；缺的、不是数的按 0。不给时成交密集区不衰减。 */
  turnover?: readonly (number | null | undefined)[]
  /** 价位取几位小数，默认 2（原版）。 */
  precision?: number
}

// ---- 参数（原版的默认值，一个不改）----
const SR_BINS = 40
const SR_MIN_BARS = 20
const EXTREME_WINDOWS = [60, 250] as const
const SWING_WINDOW = 5
const SWING_TOLERANCE = 0.01
const GAP_LOOKBACK = 120
const GAP_TOLERANCE = 0.005
const GAP_PER_SIDE = 3
const FIB_WINDOW = 120
const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786] as const
const ROUND_RANGE = 0.1
const ROUND_MAX = 8
const ROUND_MIN_DISTANCE = 0.01
/** 价位高于 / 低于收盘多少算压力 / 支撑（0.1%）。 */
const SIDE_BAND = 0.001

const finitePositive = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * 取整到 digits 位小数，平局（二进制里正好在中间的数，如 12.125）取偶数：同 Python 的 round(x, 2)。
 * toFixed 按精确值取整、平局取远离 0 的那个，非平局的数两边一样。
 */
export function roundHalfEven(value: number, digits: number): number {
  // 全程按绝对值选取整结果，最后只恢复一次符号：toFixed 对负数的结果自带负号，再取负会翻成正的。
  const magnitude = Math.abs(value)
  const fixed = magnitude.toFixed(digits)
  // 精确展开多写 60 位：double 的二进制小数在这么多位里一定写完，尾巴是「5 后全 0」才是平局。
  const exact = magnitude.toFixed(Math.min(100, digits + 60))
  const tail = exact.slice(exact.length - 60)
  let picked = Number(fixed)
  if (/^50*$/.test(tail)) {
    const lower = exact.slice(0, exact.length - 60).replace(/\.$/, '')
    if (Number(lower.slice(-1)) % 2 === 0) picked = Number(lower)
  }
  return value < 0 && picked !== 0 ? -picked : picked
}

const sideOf = (level: number, close: number): KeyLevelSide =>
  level > close * (1 + SIDE_BAND) ? 'resistance' : level < close * (1 - SIDE_BAND) ? 'support' : 'neutral'

/** 把相近的价位聚合（相邻两个相差不超过 tol 的并成一个，留较高 / 较新的那个），返回升序的代表值。 */
export function aggregateLevels(values: readonly number[], tol: number): number[] {
  if (values.length === 0) return []
  const sorted = [...values].sort((a, b) => a - b)
  const out = [sorted[0]]
  for (const value of sorted.slice(1)) {
    if (Math.abs(value - out[out.length - 1]) / out[out.length - 1] <= tol) out[out.length - 1] = value
    else out.push(value)
  }
  return out
}

/** 按离 close 的距离从近到远排（稳定：同距离的保持原来的先后）。 */
const nearestFirst = (values: number[], close: number) =>
  values.sort((a, b) => Math.abs(a - close) - Math.abs(b - close))

type Context = {
  bars: readonly Bar[]
  close: number
  precision: number
  turnover: readonly (number | null | undefined)[]
}

const make = (
  ctx: Context,
  group: KeyLevelGroup,
  id: string,
  label: string,
  value: number,
  side: KeyLevelSide,
  strength: KeyLevelStrength,
  rank?: number,
): KeyLevel => ({
  group,
  id,
  label,
  value: roundHalfEven(value, ctx.precision),
  side,
  strength,
  ...(rank === undefined ? {} : { rank }),
})

// ---- 1. 成交密集区：筹码分布（换手率衰减模型）----
// 逐日从老到新：各价位桶里的筹码先按当日换手率衰减（被换走的部分），再把当日成交量按 high~low 覆盖的桶均摊进去。
// POC = 筹码最多的桶（最多人持仓的成本区，strong）；另取高于各桶均值的筹码最多的 2 个桶（medium）。
function supportResistance(ctx: Context): KeyLevel[] {
  const { bars } = ctx
  if (bars.length < SR_MIN_BARS) return []
  const hi = Math.max(...bars.map((bar) => bar.high))
  const lo = Math.min(...bars.map((bar) => bar.low))
  if (!(hi > lo && lo > 0)) return []
  const step = (hi - lo) / SR_BINS
  const edges = Array.from({ length: SR_BINS + 1 }, (_, index) => lo + index * step)
  const chips = new Array<number>(SR_BINS).fill(0)
  bars.forEach((bar, index) => {
    const turnover = Number(ctx.turnover[index] ?? 0)
    // 换手率正常 0~100，负的与超大的钳到 [0, 100]；不是数的当 0。
    const decay = 1 - Math.max(0, Math.min(Number.isFinite(turnover) ? turnover : 0, 100)) / 100
    if (decay < 1) for (let k = 0; k < SR_BINS; k++) chips[k] *= decay
    const volume = bar.volume || 0
    if (!(volume > 0)) return
    let kLow = Math.min(Math.trunc((bar.low - lo) / step), SR_BINS - 1)
    let kHigh = Math.min(Math.trunc((bar.high - lo) / step), SR_BINS - 1)
    if (kLow > kHigh) [kLow, kHigh] = [kHigh, kLow]
    if (kHigh < 0 || kLow >= SR_BINS) return
    kLow = Math.max(kLow, 0)
    kHigh = Math.min(kHigh, SR_BINS - 1)
    const share = volume / (kHigh - kLow + 1)
    for (let k = kLow; k <= kHigh; k++) chips[k] += share
  })
  const binIds = chips.flatMap((value, k) => (value > 0 ? [k] : []))
  if (binIds.length === 0) return []
  const values = binIds.map((k) => chips[k])
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const mid = (binId: number) => (edges[binId] + edges[binId + 1]) / 2
  // 并列最大取第一个（Python 的 max 也是）。
  let poc = 0
  values.forEach((value, index) => {
    if (value > values[poc]) poc = index
  })
  const out = [
    make(ctx, 'sr', 'poc', 'Volume node (POC)', mid(binIds[poc]), sideOf(mid(binIds[poc]), ctx.close), 'strong'),
  ]
  const others = values
    .map((value, index) => ({ value, index }))
    .filter(({ value, index }) => value > mean && index !== poc)
    .sort((a, b) => b.value - a.value)
  for (const { index } of others.slice(0, 2))
    out.push(
      make(ctx, 'sr', 'node', 'Volume node', mid(binIds[index]), sideOf(mid(binIds[index]), ctx.close), 'medium'),
    )
  return out
}

// ---- 2. 枢轴点：经典公式，基准是最后一根 ----
function pivotPoints(ctx: Context): KeyLevel[] {
  const last = ctx.bars.at(-1)
  if (!last || !finitePositive(last.high) || !finitePositive(last.low) || !finitePositive(last.close)) return []
  const { high: h, low: l, close: c } = last
  const p = (h + l + c) / 3
  const lv = (id: string, label: string, value: number, side: KeyLevelSide, strength: KeyLevelStrength, rank: number) =>
    make(ctx, 'pivot', id, label, value, side, strength, rank)
  return [
    lv('P', 'Pivot P', p, 'neutral', 'strong', 0),
    lv('R1', 'Resistance R1', 2 * p - l, 'resistance', 'medium', 1),
    lv('R2', 'Resistance R2', p + (h - l), 'resistance', 'medium', 2),
    lv('R3', 'Resistance R3', h + 2 * (p - l), 'resistance', 'weak', 3),
    lv('S1', 'Support S1', 2 * p - h, 'support', 'medium', 1),
    lv('S2', 'Support S2', p - (h - l), 'support', 'medium', 2),
    lv('S3', 'Support S3', l - 2 * (h - p), 'support', 'weak', 3),
  ]
}

// ---- 3. 前高前低：60 / 250 日极值（跳过 120 日，被 250 日包含）+ 近期 swing 高低点（每侧取离现价最近的 2 个）----
function extremeLevels(ctx: Context): KeyLevel[] {
  const { bars, close } = ctx
  if (bars.length === 0) return []
  const out: KeyLevel[] = []
  for (const days of EXTREME_WINDOWS) {
    if (bars.length < days) continue
    const window = bars.slice(-days)
    const hi = Math.max(...window.map((bar) => bar.high))
    const lo = Math.min(...window.map((bar) => bar.low))
    if (finitePositive(hi)) out.push(make(ctx, 'extreme', `high${days}`, `${days}D high`, hi, 'resistance', 'strong'))
    if (finitePositive(lo)) out.push(make(ctx, 'extreme', `low${days}`, `${days}D low`, lo, 'support', 'strong'))
  }
  if (bars.length > SWING_WINDOW * 2 && close) {
    const highs = bars.map((bar) => bar.high)
    const lows = bars.map((bar) => bar.low)
    const swingHighs: number[] = []
    const swingLows: number[] = []
    for (let index = SWING_WINDOW; index < bars.length - SWING_WINDOW; index++) {
      if (highs[index] === Math.max(...highs.slice(index - SWING_WINDOW, index + SWING_WINDOW + 1)))
        swingHighs.push(highs[index])
      if (lows[index] === Math.min(...lows.slice(index - SWING_WINDOW, index + SWING_WINDOW + 1)))
        swingLows.push(lows[index])
    }
    const above = nearestFirst(
      aggregateLevels(swingHighs, SWING_TOLERANCE).filter((value) => value > close * 1.001),
      close,
    )
    for (const value of above.slice(0, 2))
      out.push(make(ctx, 'extreme', 'swing-high', 'Swing high', value, 'resistance', 'medium'))
    const below = nearestFirst(
      aggregateLevels(swingLows, SWING_TOLERANCE).filter((value) => value < close * 0.999),
      close,
    )
    for (const value of below.slice(0, 2))
      out.push(make(ctx, 'extreme', 'swing-low', 'Swing low', value, 'support', 'medium'))
  }
  return out
}

// ---- 指标列：最后一根上的均线、布林、ATR（口径见文件头）----
const last = <T>(values: readonly (T | null)[]): T | null => values.at(-1) ?? null

/** 简单均线、样本标准差（ddof = 1）、ATR（TR 的指数平滑），按整段日 K 算出来的序列。 */
export function indicatorColumns(bars: readonly Bar[]) {
  const closes = bars.map((bar) => bar.close)
  const trueRange = bars.map((bar, index) => {
    const previous = bars[index - 1]
    return previous
      ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
      : bar.high - bar.low
  })
  const biased = stdev(closes, 20)
  const sample = Math.sqrt(20 / 19)
  return {
    ma20: sma(closes, 20),
    ma60: sma(closes, 60),
    ma120: sma(closes, 120),
    std20: biased.map((value) => (value === null ? null : value * sample)),
    // alpha = 1/14、adjust = False、第一根取 TR 本身 = 长度 27 的 EMA（alpha = 2 / (27 + 1)）。
    atr14: ema(trueRange, 27),
  }
}
type Columns = ReturnType<typeof indicatorColumns>

// ---- 4. 波动通道：布林带 + 三档 Keltner ----
function bollChannel(ctx: Context, columns: Columns): KeyLevel[] {
  if (!ctx.close) return []
  const ma = last(columns.ma20)
  const std = last(columns.std20)
  if (!finitePositive(ma) || std === null || !Number.isFinite(std)) return []
  const upper = ma + 2 * std
  const lower = ma - 2 * std
  if (!finitePositive(upper) || !finitePositive(lower)) return []
  return [
    make(ctx, 'boll', 'boll-upper', 'BB upper', upper, sideOf(upper, ctx.close), 'medium'),
    make(ctx, 'boll', 'boll-lower', 'BB lower', lower, sideOf(lower, ctx.close), 'medium'),
    make(ctx, 'boll', 'boll-mid', 'BB basis', ma, sideOf(ma, ctx.close), 'medium'),
  ]
}

function keltnerBand(
  ctx: Context,
  columns: Columns,
  group: 'keltner_s' | 'keltner_m' | 'keltner_l',
  ma: number | null,
  multiplier: number,
  name: string,
): KeyLevel[] {
  const atr = last(columns.atr14)
  if (ctx.bars.length < 20 || !ctx.close || !finitePositive(atr) || !finitePositive(ma)) return []
  const upper = ma + multiplier * atr
  const lower = ma - multiplier * atr
  return [
    make(ctx, group, 'keltner-upper', `Keltner ${name} upper`, upper, sideOf(upper, ctx.close), 'medium'),
    make(ctx, group, 'keltner-lower', `Keltner ${name} lower`, lower, sideOf(lower, ctx.close), 'medium'),
  ]
}

// ---- 5. ATR 波动通道：close ± 1.5 / 2 × ATR，中性措辞，描述波动范围，不是操作指令 ----
function atrBand(ctx: Context, columns: Columns): KeyLevel[] {
  const atr = last(columns.atr14)
  if (!finitePositive(ctx.close) || !finitePositive(atr)) return []
  const { close } = ctx
  const lv = (id: string, label: string, value: number, side: KeyLevelSide, strength: KeyLevelStrength) =>
    make(ctx, 'atr_stop', id, label, value, side, strength)
  return [
    lv('atr+2', 'ATR band +2', close + 2 * atr, 'resistance', 'medium'),
    lv('atr+1.5', 'ATR band +1.5', close + 1.5 * atr, 'resistance', 'weak'),
    lv('atr-1.5', 'ATR band -1.5', close - 1.5 * atr, 'support', 'weak'),
    lv('atr-2', 'ATR band -2', close - 2 * atr, 'support', 'medium'),
  ]
}

// ---- 6. 缺口：回看 120 根里没回补的跳空缺口 ----
// 向上缺口：当日 low > 前日 high；向下缺口：当日 high < 前日 low。缺口形成后，后面任何一根 K 的 [low, high] 把缺口的真空带整个盖住
// （low <= 缺口上沿 且 high >= 缺口下沿）才算回补；只碰到边缘不算。没回补的取缺口中点，相近的（±0.5%）聚合，每个方向取离现价最近的 3 个。
function gapLevels(ctx: Context): KeyLevel[] {
  const { bars, close } = ctx
  if (bars.length < 5) return []
  const window = bars.length > GAP_LOOKBACK ? bars.slice(-GAP_LOOKBACK) : bars
  const highs = window.map((bar) => bar.high)
  const lows = window.map((bar) => bar.low)
  const up: [number, number, number][] = []
  const down: [number, number, number][] = []
  for (let index = 1; index < highs.length; index++) {
    if (
      finitePositive(highs[index]) &&
      finitePositive(lows[index]) &&
      finitePositive(highs[index - 1]) &&
      finitePositive(lows[index - 1])
    ) {
      if (lows[index] > highs[index - 1]) up.push([index, highs[index - 1], lows[index]])
      else if (highs[index] < lows[index - 1]) down.push([index, highs[index], lows[index - 1]])
    }
  }
  const unfilled = (gaps: [number, number, number][]): number[] => {
    const mids: number[] = []
    for (const [index, gapLow, gapHigh] of gaps) {
      let filled = false
      for (let next = index + 1; next < highs.length; next++) {
        if (lows[next] <= gapHigh && highs[next] >= gapLow) {
          filled = true
          break
        }
      }
      if (!filled) mids.push((gapLow + gapHigh) / 2)
    }
    return nearestFirst(aggregateLevels(mids, GAP_TOLERANCE), close).slice(0, GAP_PER_SIDE)
  }
  return [
    ...unfilled(up).map((mid) => make(ctx, 'gap', 'gap-up', 'Gap up', mid, sideOf(mid, close), 'medium')),
    ...unfilled(down).map((mid) => make(ctx, 'gap', 'gap-down', 'Gap down', mid, sideOf(mid, close), 'medium')),
  ]
}

// ---- 7. 斐波那契回撤：近 120 根的最高与最低；高点在低点之后是上涨波段（从高点往下量），否则从低点往上量 ----
function fibonacciLevels(ctx: Context): KeyLevel[] {
  const { bars, close } = ctx
  if (bars.length < 10) return []
  const window = bars.length > FIB_WINDOW ? bars.slice(-FIB_WINDOW) : bars
  const highs = window.map((bar) => bar.high)
  const lows = window.map((bar) => bar.low)
  const hiValue = Math.max(...highs)
  const loValue = Math.min(...lows)
  // 并列取第一次出现的（Python 的 list.index 也是）。
  const hiPos = highs.indexOf(hiValue)
  const loPos = lows.indexOf(loValue)
  if (!finitePositive(hiValue) || !finitePositive(loValue) || hiValue <= loValue) return []
  const range = hiValue - loValue
  const upTrend = hiPos > loPos
  return FIB_RATIOS.map((ratio) => {
    const value = upTrend ? hiValue - range * ratio : loValue + range * ratio
    const percent = (Math.trunc(ratio * 1000) / 10).toFixed(1)
    return make(ctx, 'fib', `fib${percent}`, `Fib ${percent}%`, value, sideOf(value, close), 'medium')
  })
}

// ---- 8. 整数关口：现价 ±10% 里离现价最近的 8 个整数位，步长随价格量级走，距现价不到 1% 的不要 ----
function roundNumbers(ctx: Context): KeyLevel[] {
  const { close } = ctx
  if (!finitePositive(close)) return []
  const step = close < 10 ? 0.5 : close < 20 ? 1 : close < 100 ? 5 : close < 500 ? 10 : 50
  const lo = close * (1 - ROUND_RANGE)
  const hi = close * (1 + ROUND_RANGE)
  const start = (Math.trunc(lo / step) + (lo % step > 0 ? 1 : 0)) * step
  const candidates: number[] = []
  for (let value = start; value <= hi; value += step) if (value > 0) candidates.push(roundHalfEven(value, 2))
  nearestFirst(candidates, close)
  const out: KeyLevel[] = []
  for (const value of candidates.slice(0, ROUND_MAX)) {
    if (Math.abs(value - close) / close < ROUND_MIN_DISTANCE) continue
    out.push(make(ctx, 'round', 'round', `Round ${value}`, value, sideOf(value, close), 'weak'))
  }
  return out
}

/** 一组 TSP 的价位：每组一个数组，没有的（数据不够、算不出）是空数组。bars 是日 K，从老到新。 */
export function computeKeyLevels(bars: readonly Bar[], options: KeyLevelOptions = {}): KeyLevels {
  const empty = Object.fromEntries(KEY_LEVEL_GROUPS.map((group) => [group, []])) as unknown as KeyLevels
  if (bars.length === 0) return empty
  const ctx: Context = {
    bars,
    close: bars[bars.length - 1].close,
    precision: options.precision ?? 2,
    turnover: options.turnover ?? [],
  }
  const columns = indicatorColumns(bars)
  return {
    sr: supportResistance(ctx),
    pivot: pivotPoints(ctx),
    extreme: extremeLevels(ctx),
    boll: bollChannel(ctx, columns),
    keltner_s: keltnerBand(ctx, columns, 'keltner_s', last(columns.ma20), 2, 'short'),
    keltner_m: keltnerBand(ctx, columns, 'keltner_m', last(columns.ma60), 2.5, 'mid'),
    keltner_l: keltnerBand(ctx, columns, 'keltner_l', last(columns.ma120), 3, 'long'),
    atr_stop: atrBand(ctx, columns),
    gap: gapLevels(ctx),
    fib: fibonacciLevels(ctx),
    round: roundNumbers(ctx),
  }
}

// ---- 用法：现价两侧最近的价位、同价合并 ----

/** 一个价位在界面上排一行要的：离现价的百分比（带符号，现价之上为正）。T 是价位的类型，应用可以往里加自己的组（如 A 股的涨跌停价）。 */
export type NearbyLevel<T extends { value: number } = KeyLevel> = T & { distance: number }

/**
 * 现价两侧最近的价位（TSP 的价位提醒窗里「推荐价位」的做法）：所有组摊平，按离现价从近到远排，同一个价（按 precision 取整后相同）只留最近排到的那条，
 * 同距离的留传进来时靠前的，高于现价的取 perSide 条、低于的取 perSide 条；跟现价相等的不算哪一侧。distance = (价位 / 现价 − 1) × 100。
 */
export function nearbyLevels<T extends { value: number }>(
  levels: readonly T[],
  price: number,
  perSide = 3,
  precision = 2,
): { above: NearbyLevel<T>[]; below: NearbyLevel<T>[] } {
  if (!finitePositive(price)) return { above: [], below: [] }
  const seen = new Set<string>()
  const unique = levels
    .filter((level) => finitePositive(level.value))
    .map((level, order) => ({ level, order }))
    .sort((a, b) => Math.abs(a.level.value - price) - Math.abs(b.level.value - price) || a.order - b.order)
    .map(({ level }) => level)
    .filter((level) => {
      const key = level.value.toFixed(precision)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .map((level): NearbyLevel<T> => ({ ...level, distance: (level.value / price - 1) * 100 }))
  return {
    above: unique.filter((level) => level.value > price).slice(0, perSide),
    below: unique.filter((level) => level.value < price).slice(0, perSide),
  }
}
