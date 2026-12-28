// SPDX-License-Identifier: AGPL-3.0-only
import { applyBarUpdate, inferPrecision, normalizeBars, prependBars, type UpdateKind } from './bars'
import type { Bar, SeriesType } from './types'

// 加上的序列（对比、叠加的品种，#143）。时间轴照 TradingView 由主序列定，序列对到主序列的 K 线上：
// TradingView Charting Library 文档「Extending the time scale」：「The tick marks on the time scale are defined by the times
// in the main series」，主序列没有 K 线的时刻不显示（扩展时间轴不做）。数据接口照 lightweight-charts 的 ISeriesApi，
// 价格轴照它的 priceScaleId：主价格轴那一边的 id 跟主序列共用，另一边是副价格轴，别的 id 是叠加轴。见决策记录 0014。

/** 加上的序列能画成什么：线、面积、蜡烛、美国线（TradingView 比较、叠加品种的常用样式）。 */
export type AddedSeriesType = Extract<SeriesType, 'line' | 'area' | 'candles' | 'bars'>
export const ADDED_SERIES_TYPES: readonly AddedSeriesType[] = ['line', 'area', 'candles', 'bars']

export type SeriesOptions = {
  /** 线、面积的颜色，也是价格轴上最新值标签的底色。 */
  color: string
  /** 蜡烛、美国线的涨跌色；null 用图的涨跌色。 */
  up: string | null
  down: string | null
  /**
   * 'right' / 'left'：右、左价格轴（照 lightweight-charts，id 就是哪一边）。主价格轴在 `priceScale.side` 那一边（默认右）：
   * 用主价格轴那一边的 id，跟主序列共用主图价格轴、自动缩放一起算；用另一边的 id，是副价格轴（自己缩放，图那一边画坐标轴，
   * 有序列放上去才画）；别的 id：叠加轴（不画坐标轴、自己缩放）。几个序列给同一个 id 就共用。
   */
  priceScaleId: string
  /**
   * 画在哪一格：null 是主图；给了一个 id，就放进以这个 id 命名的副图（主图下面新开的一格，跟指标的副图一样共用高度、分隔条、
   * 折叠与最大化按钮），同一个 id 的序列共用一格。副图有自己的价格轴、自己缩放，priceScaleId 在那里不起作用，
   * 也不吃主图价格轴的百分比坐标。照 TradingView 比较品种的「Move to → New pane below」；lightweight-charts 的 addSeries
   * 按窗格序号（paneIndex）放，我们的窗格按 id 认（指标的副图也是），所以这里给 id。id 别跟指标实例的 id 重。
   */
  pane: string | null
  /** 价格轴上标出最新值（照 lightweight-charts 的 lastValueVisible）。叠加轴没有坐标轴，不标。 */
  lastValueVisible: boolean
  /** 关了不画、不算进自动缩放、不标最新值（数据照收）。 */
  visible: boolean
  /** 价格小数位；null 从数据推断。 */
  precision: number | null
}

export const DEFAULT_SERIES_OPTIONS: SeriesOptions = {
  color: '#4fa3ff',
  up: null,
  down: null,
  priceScaleId: 'right',
  pane: null,
  lastValueVisible: true,
  visible: true,
  precision: null,
}

/** 序列放进的副图的 id；画在主图上是 null（'main' 也算主图）。 */
export const seriesPaneId = (options: Pick<SeriesOptions, 'pane'>): string | null =>
  options.pane && options.pane !== 'main' ? options.pane : null

/**
 * 把序列的 K 线对到主序列上：返回跟主序列一样长的数组，第 i 项是落在主序列第 i 根里的那些并成的一根，没有是 null。
 * - 一根落在开盘时间不晚于它的最后一根主序列 K 线里：K 线按开盘时间标，时间 t 的一根属于 t 及以前最近开的那根。
 *   照 TradingView 的 continuous mapping 把不在主序列时间上的点挪到一根主序列 K 线上（它挪到后一根，这里挪到包含它的那根）。
 * - 早于主序列第一根的不显示；晚于最后一根的都落在最后一根里（实时时序列比主序列先到下一分钟）。
 * - 几根落进同一根时并成一根：开取第一根、收取最后一根、高低取最大最小、量相加；时间是主序列那根的。
 * 两边都按时间升序，一趟走完。
 */
export function alignBars(main: readonly Bar[], bars: readonly Bar[]): (Bar | null)[] {
  const out: (Bar | null)[] = new Array(main.length).fill(null)
  let k = -1
  for (const bar of bars) {
    while (k + 1 < main.length && main[k + 1].time <= bar.time) k++
    if (k < 0) continue
    const into = out[k]
    out[k] = into
      ? {
          time: into.time,
          open: into.open,
          high: Math.max(into.high, bar.high),
          low: Math.min(into.low, bar.low),
          close: bar.close,
          volume: into.volume + bar.volume,
        }
      : { time: main[k].time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume }
  }
  return out
}

/** 序列在可见范围里画的一点：第几根主序列 K 线、那里的 K 线（百分比坐标时已换算到主序列的基准上）。 */
export type SeriesPoint = { index: number; bar: Bar }

let nextId = 0

/** 一个加上的序列：原始 K 线、对齐到主序列上的、这一帧画的点。不碰 DOM 与画布。 */
export class AddedSeries {
  readonly id = `series-${++nextId}`
  raw: Bar[] = []
  aligned: (Bar | null)[] = []
  precision = 2
  /** 这一帧画的点：可见范围里的，加上两边各最近的一个（线从画面外连进来）；百分比坐标时换算过。fit 时算。 */
  points: SeriesPoint[] = []
  /** 价格轴上最新值标签的值（换算过）；不标、算不出来时是 null。fit 时算。 */
  lastValue: number | null = null

  readonly type: AddedSeriesType
  options: SeriesOptions
  constructor(type: AddedSeriesType, options: SeriesOptions) {
    this.type = type
    this.options = options
  }

  setData(bars: readonly Bar[], main: readonly Bar[]) {
    this.raw = normalizeBars(bars)
    this.realign(main)
  }

  prependData(bars: readonly Bar[], main: readonly Bar[]): number {
    const result = prependBars(this.raw, bars)
    if (result.added === 0) return 0
    this.raw = result.bars
    this.realign(main)
    return result.added
  }

  /** 实时更新，规则同主序列；返回有没有收下。 */
  update(bar: Bar, kind: UpdateKind | undefined, main: readonly Bar[], back?: number): boolean {
    const result = applyBarUpdate(this.raw, bar, kind, back)
    if (result.kind === 'ignored') return false
    this.raw = result.bars
    this.realign(main)
    return true
  }

  /** 拿掉最右边 count 根。 */
  pop(count: number, main: readonly Bar[]) {
    this.raw = this.raw.slice(0, -count)
    this.realign(main)
  }

  /** 主序列或自己的数据变了：重新对齐、重推精度。 */
  realign(main: readonly Bar[]) {
    this.aligned = alignBars(main, this.raw)
    this.precision = this.options.precision ?? inferPrecision(this.raw)
  }

  /**
   * 算这一帧画的点与最新值：可见范围 [from, to] 里对上了的，加上范围外两边各最近的一个。
   * factor：值乘多少（百分比坐标时把序列换算到主序列的基准上，见 ChartModel.fit；别的坐标是 1），null 表示这一帧不画。
   */
  prepare(from: number, to: number, factor: number | null) {
    this.points = []
    this.lastValue = null
    if (factor === null) return
    const scaled = (bar: Bar): Bar =>
      factor === 1
        ? bar
        : { ...bar, open: bar.open * factor, high: bar.high * factor, low: bar.low * factor, close: bar.close * factor }
    let before = from - 1
    while (before >= 0 && !this.aligned[before]) before--
    if (before >= 0) this.points.push({ index: before, bar: scaled(this.aligned[before]!) })
    for (let index = Math.max(0, from); index <= to && index < this.aligned.length; index++) {
      const bar = this.aligned[index]
      if (bar) this.points.push({ index, bar: scaled(bar) })
    }
    let after = to + 1
    while (after < this.aligned.length && !this.aligned[after]) after++
    if (after < this.aligned.length) this.points.push({ index: after, bar: scaled(this.aligned[after]!) })
    const last = this.last()
    if (last) this.lastValue = last.close * factor
  }

  /** 对上了的最新一根（价格轴上的最新值、标签的涨跌色）；一根都没对上是 null。 */
  last(): Bar | null {
    for (let index = this.aligned.length - 1; index >= 0; index--) if (this.aligned[index]) return this.aligned[index]
    return null
  }

  /** 可见范围里第一个对上了的值（百分比坐标的基准）；没有是 null。 */
  firstVisible(from: number, to: number): number | null {
    for (let index = Math.max(0, from); index <= to && index < this.aligned.length; index++) {
      const bar = this.aligned[index]
      if (bar) return bar.close
    }
    return null
  }
}
