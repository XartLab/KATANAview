// SPDX-License-Identifier: AGPL-3.0-only
import { fromLog, toLog } from '../drawings/line-geometry'
import { approach, MOTION } from '../motion/motion'
import type { PriceScaleMode } from './types'
import { formatAxisPrice } from './format'

// 价格轴照 TradingView：自动模式按可见 K 线的最高最低 + 上下边距定范围；拖价格轴拉伸、竖直拖图平移后转手动；
// 常规 / 对数 / 百分比（以第一根可见收盘为 0%）/ 以 100 为基准（第一根可见收盘记为 100）四种坐标，可反转。范围存在变换后的坐标里。
// 以 100 为基准照 TradingView 的 Indexed to 100（2026-10-10 读自其博客「Indexed Scale – New Tool to Compare Changes」与帮助中心
// 「How to configure your Supercharts」）：「the first value is set to 100, and later values are 100 plus each symbol's percentage
// change from the first value」。两篇都没写「第一个值」是可见的第一根还是数据的第一根，这里跟百分比一样取可见的第一根。
// 自动范围变化时照 OpenMarket 平滑过去（ease）；第一次、换模式、百分比坐标直接到位（snap）；差不到半个像素不追。
// 手势中（拖动、甩、滚轮平移、缩放动画）照 OpenMarket 走「包络」：价格出界才往外扩并多留 8%，宽出 1.6 倍才收，不跟着每根 K 线抖。

export type PriceScaleOptions = {
  mode: PriceScaleMode
  inverted: boolean
  autoScale: boolean
  marginTop: number
  marginBottom: number
  /** 自动缩放围绕这个价对称（ChartOptions.priceScale.centerOn）；不写、null 是照可见范围贴合。 */
  centerOn?: number | null
}

/** 可画层在最高价和最低价之外分别需要的最小空间，单位 CSS 像素。 */
export type ScaleMargins = { above: number; below: number }

const TINY = 1e-12
const MIN_INNER = 0.05
/** 包络参数与缓动死区，照 OpenMarket（headroom 0.08、slack max(1.05 + 2 × headroom, 1.6)、0.5px）。 */
const ENVELOPE = { headroom: 0.08, slack: 1.6 }
const EASE_DEADBAND_PX = 0.5

/** 百分比与以 100 为基准都是相对基准的坐标：基准随可见范围变，范围不走包络，刻度不淡入淡出。 */
export const isRelative = (mode: PriceScaleMode) => mode === 'percent' || mode === 'indexed'

export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const tol = raw * TINY
  for (const unit of [1, 2, 2.5, 5, 10]) if (unit * magnitude >= raw - tol) return unit * magnitude
  return 10 * magnitude
}

function cleanTick(value: number, step: number): number {
  if (value === 0) return 0
  const exp = Math.floor(Math.log10(Math.abs(step)))
  const places = Math.max(0, 1 - exp)
  return places <= 20 ? Number(value.toFixed(places)) : Number(value.toPrecision(12))
}

export class PriceScale {
  height = 0
  mode: PriceScaleMode
  inverted: boolean
  autoScale: boolean
  marginTop: number
  marginBottom: number
  centerOn: number | null = null
  /**
   * 宿主给的价格写法（ChartOptions.priceFormatter）：常规与对数坐标下，刻度、十字线价格标签、现价标签都用它写；
   * null 按品种精度写。百分比与以 100 为基准是相对坐标，不用它。
   */
  formatter: ((price: number) => string) | null = null
  private min = 0
  private max = 1
  private base = 1
  private targetMin = 0
  private targetMax = 1
  private fitted = false
  private envelope: { min: number; max: number } | null = null

  constructor(options: PriceScaleOptions) {
    this.mode = options.mode
    this.inverted = options.inverted
    this.autoScale = options.autoScale
    this.marginTop = options.marginTop
    this.marginBottom = options.marginBottom
    this.centerOn = options.centerOn ?? null
  }

  setOptions(options: Partial<PriceScaleOptions>) {
    if (options.mode !== undefined && options.mode !== this.mode) {
      this.mode = options.mode
      this.autoScale = true
      this.fitted = false
    }
    if (options.inverted !== undefined) this.inverted = options.inverted
    if (options.autoScale !== undefined) this.autoScale = options.autoScale
    if (options.marginTop !== undefined) this.marginTop = options.marginTop
    if (options.marginBottom !== undefined) this.marginBottom = options.marginBottom
    if (options.centerOn !== undefined) this.centerOn = options.centerOn
  }

  setHeight(height: number) {
    this.height = Math.max(1, height)
  }

  /** 百分比或以 100 为基准：坐标相对基准（可见的第一根收盘）。 */
  get relative(): boolean {
    return isRelative(this.mode)
  }

  /** 贴合过至少一次（范围是真的，不是初始的 0 到 1）。 */
  get isFitted(): boolean {
    return this.fitted
  }

  toT(price: number): number {
    if (this.mode === 'log') return toLog(price)
    if (this.mode === 'percent') return ((price - this.base) / (Math.abs(this.base) || 1)) * 100
    if (this.mode === 'indexed') return 100 + ((price - this.base) / (Math.abs(this.base) || 1)) * 100
    return price
  }

  fromT(value: number): number {
    if (this.mode === 'log') return fromLog(value)
    if (this.mode === 'percent') return this.base + (value / 100) * (Math.abs(this.base) || 1)
    if (this.mode === 'indexed') return this.base + ((value - 100) / 100) * (Math.abs(this.base) || 1)
    return value
  }

  /**
   * 用可见范围的最低、最高价与百分比基准更新；手动模式下只更新基准（force 时手动也贴合一次，锁定比例时量比例前用）。
   * ease：只定目标，由 ease() 逐帧追过去。
   */
  autoFit(
    low: number,
    high: number,
    base: number,
    how: 'snap' | 'ease' = 'snap',
    force = false,
    margins?: ScaleMargins,
  ) {
    this.base = base
    if (!this.autoScale && !force) return
    let a = this.toT(Math.min(low, high))
    let b = this.toT(Math.max(low, high))
    if (!Number.isFinite(a) || !Number.isFinite(b)) return
    // 围绕基准价对称：只在常规坐标下（对数、百分比的「正中」不是同一个意思）；上下取离基准价更远的那一边，边距照旧。
    const center = this.mode === 'normal' && Number.isFinite(this.centerOn) ? this.centerOn : null
    if (center !== null) {
      const reach = Math.max(Math.abs(center - a), Math.abs(b - center))
      a = center - reach
      b = center + reach
    }
    if (b - a < TINY) {
      const pad = this.mode === 'log' ? 0.005 : Math.abs(a) * 0.005 || 1
      a -= pad
      b += pad
    }
    let { marginTop, marginBottom } = this
    if (margins && this.autoScale && this.height > 0) {
      // 先在变换后的价格方向留白，反转只在 yOf 做一次。窗格小到放不下时优先保留价格。
      const symmetric = center !== null ? Math.max(margins.above, margins.below) : null
      const top = Math.max(marginTop, (symmetric ?? margins.above) / this.height)
      const bottom = Math.max(marginBottom, (symmetric ?? margins.below) / this.height)
      if (top + bottom <= 1 - MIN_INNER) {
        marginTop = top
        marginBottom = bottom
      }
    }
    const inner = Math.max(MIN_INNER, 1 - marginTop - marginBottom)
    const span = (b - a) / inner
    this.targetMin = a - span * marginBottom
    this.targetMax = b + span * marginTop
    if (this.envelope && this.fitted && !this.relative) this.applyEnvelope()
    if (how === 'snap' || !this.fitted || this.relative || force) {
      this.min = this.targetMin
      this.max = this.targetMax
    }
    this.fitted = true
  }

  /** 手势开始 / 结束：开始时以当前显示的范围为包络；结束后下一次自动范围回到贴合（再平滑过去）。 */
  hold(on: boolean) {
    if (!on) this.envelope = null
    else if (!this.envelope) this.envelope = { min: this.min, max: this.max }
  }

  /** 目标超出包络就往外扩（多留 headroom），没超出但包络宽过目标 slack 倍就收；其余不动。目标改成包络。 */
  private applyEnvelope() {
    const envelope = this.envelope!
    const span = this.targetMax - this.targetMin
    let { min, max } = envelope
    if (this.targetMax > max) max = this.targetMax + ENVELOPE.headroom * span
    if (this.targetMin < min) min = this.targetMin - ENVELOPE.headroom * span
    if (min === envelope.min && max === envelope.max && max - min > ENVELOPE.slack * span) {
      max = this.targetMax + ENVELOPE.headroom * span
      min = this.targetMin - ENVELOPE.headroom * span
    }
    this.envelope = { min, max }
    this.targetMin = min
    this.targetMax = max
  }

  /** 往自动范围的目标追一步，返回是否还在动。差不到半个像素就直接到位（照 OpenMarket 的缓动死区，免得一直细抖）。 */
  ease(dt: number): boolean {
    if (!this.autoScale) return false
    const pixels =
      (Math.max(Math.abs(this.targetMin - this.min), Math.abs(this.targetMax - this.max)) /
        Math.abs(this.max - this.min || 1)) *
      this.height
    if (pixels < EASE_DEADBAND_PX) {
      this.min = this.targetMin
      this.max = this.targetMax
      return false
    }
    this.min = approach(this.min, this.targetMin, MOTION.scaleEaseRate, dt)
    this.max = approach(this.max, this.targetMax, MOTION.scaleEaseRate, dt)
    return true
  }

  /** 下一次自动范围直接到位（换品种、重新加载）。 */
  resetFit() {
    this.fitted = false
  }

  yOf(price: number): number {
    const span = this.max - this.min
    if (!Number.isFinite(span) || Math.abs(span) <= TINY * Math.max(1, Math.abs(this.max), Math.abs(this.min))) {
      return this.height / 2
    }
    const ratio = (this.max - this.toT(price)) / span
    return (this.inverted ? 1 - ratio : ratio) * this.height
  }

  priceAt(y: number): number {
    if (!(this.height > 0)) return this.fromT((this.min + this.max) / 2)
    const ratio = this.inverted ? 1 - y / this.height : y / this.height
    return this.fromT(this.max - ratio * (this.max - this.min))
  }

  /** 现在显示的价格范围（低、高，已换回价格；百分比、以 100 为基准按当前基准换回）。 */
  priceRange(): { low: number; high: number } {
    const a = this.fromT(this.min)
    const b = this.fromT(this.max)
    return { low: Math.min(a, b), high: Math.max(a, b) }
  }

  /** 宿主给定价格范围（别的图同价同高）：直接到位，转手动。范围不成立（非有限、低不小于高）什么也不做。 */
  setPriceRange(low: number, high: number) {
    const a = this.toT(Math.min(low, high))
    const b = this.toT(Math.max(low, high))
    if (!Number.isFinite(a) || !Number.isFinite(b) || !(b - a > TINY)) return
    this.autoScale = false
    this.fitted = true
    this.min = a
    this.max = b
  }

  /** 拖价格轴：factor > 1 拉开（看得更细），以中心为准。转手动。 */
  stretch(factor: number) {
    if (!Number.isFinite(factor) || !(factor > 0)) return
    const center = (this.min + this.max) / 2
    const half = ((this.max - this.min) / 2) * factor
    if (!Number.isFinite(half) || !(half > 0)) return
    this.autoScale = false
    this.min = center - half
    this.max = center + half
  }

  /** 竖直拖图：内容跟着手走 dy 像素。转手动。 */
  shift(dy: number) {
    this.autoScale = false
    const delta = (dy / this.height) * (this.max - this.min) * (this.inverted ? -1 : 1)
    this.min += delta
    this.max += delta
  }

  /**
   * 锁定价格与 K 线比例用（照 TradingView 的 Lock price to bar ratio，见 ChartModel.fit）：比例是「每像素的价格范围（变换后的坐标）
   * 乘每根 K 线的像素宽」，一条趋势线在图上的斜率是它的价格斜率除以这个比例，比例不变夹角就不变。spacing 是每根 K 线的像素宽。
   */
  ratio(spacing: number): number {
    return ((this.max - this.min) / this.height) * spacing
  }

  /** 按锁定的比例重定范围：中心不动，范围 = 比例 × 高 ÷ K 线间距。转手动。 */
  holdRatio(ratio: number, spacing: number) {
    if (!Number.isFinite(ratio) || !(ratio > 0) || !Number.isFinite(spacing) || !(spacing > 0) || !(this.height > 0)) {
      return
    }
    const center = (this.min + this.max) / 2
    const half = (ratio * this.height) / spacing / 2
    if (!Number.isFinite(half) || !(half > 0)) return
    this.autoScale = false
    this.min = center - half
    this.max = center + half
  }

  /** 价格相对基准（可见的第一根收盘）的涨跌，写成 +1.23%；不论坐标是哪种模式（现价标签的「价格和百分比值」用）。 */
  percentFromBase(price: number): string {
    const value = ((price - this.base) / (Math.abs(this.base) || 1)) * 100
    const shown = Math.abs(value) < 0.005 ? 0 : value
    return `${shown > 0 ? '+' : ''}${shown.toFixed(2)}%`
  }

  /** 价格本身的写法（不论坐标模式）：宿主给了函数就用它，否则按精度。 */
  formatPrice(price: number, precision: number): string {
    return this.formatter ? this.formatter(price) : formatAxisPrice(price, precision)
  }

  format(price: number, precision: number): string {
    if (this.mode === 'percent') return this.percentFromBase(price)
    // 以 100 为基准写成普通的数（104.32），不带符号与百分号。
    if (this.mode === 'indexed') return this.toT(price).toFixed(2)
    return this.formatPrice(price, precision)
  }

  ticks(minSpacing: number): { price: number; y: number }[] {
    if (this.height <= 0 || !(minSpacing > 0) || !Number.isFinite(minSpacing)) return []
    const low = Math.min(this.min, this.max)
    const high = Math.max(this.min, this.max)
    if (!Number.isFinite(low) || !Number.isFinite(high) || !(high > low)) return []
    if (this.mode === 'log') return this.logTicks(low, high, minSpacing)
    const step = niceStep(((high - low) * minSpacing) / this.height)
    const tol = step * 1e-9
    const out: { price: number; y: number }[] = []
    for (let k = Math.ceil((low - tol) / step); k * step <= high + tol && out.length < 1000; k++) {
      const value = cleanTick(k * step, step)
      const price = this.relative ? this.fromT(value) : value
      out.push({ price, y: this.yOf(price) })
    }
    return out
  }

  private logTicks(low: number, high: number, minSpacing: number) {
    const candidates: { price: number; rank: number }[] = []
    const firstDecade = Math.max(-307, Math.floor(low) - 1)
    const lastDecade = Math.min(307, Math.ceil(high))
    for (let decade = firstDecade; decade <= lastDecade; decade++) {
      ;[
        [1, 0],
        [5, 1],
        [2, 2],
        [3, 3],
        [1.5, 4],
        [7, 5],
        [4, 6],
        [6, 7],
        [8, 8],
        [9, 9],
      ].forEach(([mantissa, rank]) => {
        const price = Number(`${mantissa}e${decade}`)
        if (!(price > 0) || !Number.isFinite(price)) return
        const t = Math.log10(price)
        if (t >= low - TINY && t <= high + TINY) candidates.push({ price, rank })
      })
    }
    const placed: { price: number; y: number }[] = []
    for (const item of candidates.sort((a, b) => a.rank - b.rank)) {
      const y = this.yOf(item.price)
      if (placed.every((other) => Math.abs(other.y - y) >= minSpacing)) placed.push({ price: item.price, y })
    }
    if (placed.length >= 2) return placed.sort((a, b) => a.price - b.price)
    const pLow = 10 ** low
    const pHigh = 10 ** high
    if (!Number.isFinite(pLow) || !Number.isFinite(pHigh) || !(pHigh > pLow)) {
      return placed.sort((a, b) => a.price - b.price)
    }
    const step = niceStep(((pHigh - pLow) * minSpacing) / this.height)
    if (!(step > 0) || !Number.isFinite(step)) return placed.sort((a, b) => a.price - b.price)
    const tol = step * 1e-9
    const out: { price: number; y: number }[] = []
    for (let k = Math.ceil((pLow - tol) / step); k * step <= pHigh + tol && out.length < 1000; k++) {
      const price = cleanTick(k * step, step)
      if (!(price > 0)) continue
      const y = this.yOf(price)
      if (out.every((other) => Math.abs(other.y - y) >= minSpacing)) out.push({ price, y })
    }
    return out
  }
}
