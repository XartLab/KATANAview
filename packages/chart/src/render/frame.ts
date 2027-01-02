// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceScale } from '../model/price-scale'
import type { AddedSeriesType, SeriesPoint } from '../model/series'
import type { TimeScale } from '../model/time-scale'
import { DAY_MS, isDayBars, previousDayClose } from '../model/session'
import { TimeMarks } from '../model/time-ticks'
import type { AxisLabelMode, Bar, ChartOptions, LegendBox } from '../model/types'
import type { ChartPrimitive } from '../primitives/primitive'
import type { StudyOutput, StudyTable } from '../studies/types'
import { CANDLE, candleWidth, wickWidth } from './candle-geometry'
import type { FootprintCache } from './footprint'
import { px } from './canvas'

// 一帧要画的全部输入（Frame）与跟它相关的取值：窗格视角、可见范围、刻度、柱宽。
// 全部在设备像素里画（坐标 × dpr 再取整），线条与实体边缘清晰。窗格内容在平移到窗格顶部的坐标系里画，
// 所以 K 线和指标的画法不用关心自己在第几格。

/**
 * paneHeight 是全部窗格加分隔线的总高（时间轴在它下面）。leftWidth 是左价格轴的宽（没有左轴时 0）、axisWidth 是右价格轴的宽
 * （没有右轴时 0）：绘图区从 leftWidth 往右，窗格里的东西都在平移到绘图区左边的坐标系里画（x 相对绘图区，
 * 照 lightweight-charts 的坐标相对窗格）。主价格轴在哪一边是选项 `priceScale.side`，副价格轴在另一边。
 */
export type Layout = {
  width: number
  height: number
  paneWidth: number
  paneHeight: number
  axisWidth: number
  axisHeight: number
  leftWidth: number
  dpr: number
}

/**
 * 一个窗格：主图（K 线 + 叠加指标）或一个副图指标。format 是这格价格轴的数字格式。
 * collapsed：收成了细条（折叠，或别的格最大化了）：不画内容、刻度、价格标签和十字线的横线，只留分隔线。
 */
export type PaneView = {
  id: string
  top: number
  height: number
  price: PriceScale
  format: (value: number) => string
  main: boolean
  collapsed: boolean
  studies: readonly { id: string; name: string; output: StudyOutput; visible: boolean }[]
}

/**
 * 一个加上的序列（对比、叠加的品种），画在主图上：points 是这一帧画的点（可见范围里的，加上两边各最近的一个），
 * price 是它的价格轴（主图的或叠加轴），label 是主图价格轴上的最新值标签（没有是 null）。
 */
export type SeriesView = {
  id: string
  /** 画在哪一格副图（窗格 id）；null 是主图。 */
  pane?: string | null
  type: AddedSeriesType
  price: PriceScale
  color: string
  up: string
  down: string
  points: readonly SeriesPoint[]
  /** 最新值标签，axis 是标在主价格轴还是副价格轴上。 */
  label: { price: number; text: string; background: string; axis: 'primary' | 'secondary' } | null
}

/** 一字（开高低收同价，A 股涨停、跌停封死）：开收相同，没有「开盘比收盘」可比。 */
export const isFlat = (bar: Bar) => bar.open === bar.high && bar.high === bar.low && bar.low === bar.close

export type FlatTrend = 'up' | 'down' | 'neutral'

/** A 股涨跌幅档：ST 5%、主板 10%、创业板与科创板 20%、北交所 30%；上市首日没有限制，没有上一根收盘的也走不到这里（中性）。 */
const LIMIT_RATES = [0.05, 0.1, 0.2, 0.3] as const
const cents = (price: number) => Math.round(price * 100 + 1e-9) / 100

/**
 * 一字板（limitBoard 开着、这一根一字）的涨跌，颜色只在这里算，蜡烛、简化画法、现价标签、成交量都用它；不是一字板或没开 limitBoard 是 null。
 * 纯本地规则，不联网、不等数据：P 是上一根收盘（分钟线是上一个交易日最后一根收盘；没有就中性）。
 * 日线、日内线：收盘等于 P 的某一档涨停价（四舍五入到分，容差 options.limitTolerance）是涨，等于跌停价是跌，其余中性。
 * 周线、月线（一根跨好几天）不判涨跌停，收盘跟 P 比。
 * 除权除息日交易所的参考价不是上一根收盘，那天的一字板多半落在涨跌停价之外，是中性色；这是有意的，不是缺陷。
 * 只有送转派现恰好让新涨停价等于原收盘的跌停价时才会画反（如前收 11、参考价 9、涨停 9.90），极少见，接受。
 * bar 给了就用它代替 bars[index]（实时补间时的真实最新一根）。
 */
export function flatTrend(
  options: ChartOptions,
  bars: readonly Bar[],
  index: number,
  bar: Bar | undefined = bars[index],
): FlatTrend | null {
  if (!options.limitBoard || !bar || !isFlat(bar)) return null
  const spansDays = isDayBars(options) && options.intervalMs !== DAY_MS
  const previous = spansDays
    ? (bars[index - 1]?.close ?? null)
    : previousDayClose(bars, index, options.intervalMs, options.dayBars)
  if (previous === null || !(previous > 0)) return 'neutral'
  if (spansDays) return bar.close === previous ? 'neutral' : bar.close > previous ? 'up' : 'down'
  const tolerance = options.limitTolerance + 1e-9
  const hits = (sign: 1 | -1) =>
    LIMIT_RATES.some((rate) => Math.abs(bar.close - cents(previous * (1 + sign * rate))) <= tolerance)
  // 几分钱的价，一分钱的容差会同时碰上两边：方向以收盘比昨收为准。
  if (bar.close > previous && hits(1)) return 'up'
  return bar.close < previous && hits(-1) ? 'down' : 'neutral'
}

/**
 * 这一根算涨还是算跌：按 options.candleDirection 比开收，或比上一根收盘（第一根没有上一根，用开盘）。
 * A 股一字板（options.limitBoard）见 flatTrend：涨停涨、跌停跌、拿不到参考价按涨（成交量柱这类只分两色的地方）。
 */
export function barUp(frame: Frame, index: number): boolean {
  const bar = frame.bars[index]
  const flat = flatTrend(frame.options, frame.bars, index)
  if (flat) return flat !== 'down'
  const reference =
    frame.options.candleDirection === 'prevClose' ? (frame.bars[index - 1]?.close ?? bar.open) : bar.open
  return bar.close >= reference
}

export type Frame = {
  bars: readonly Bar[]
  time: TimeScale
  /** 主图价格轴。 */
  price: PriceScale
  options: ChartOptions
  precision: number
  layout: Layout
  now: number
  /** 省略时只有主图一格。 */
  panes?: readonly PaneView[]
  /** 加上的序列（画在主图上，按加的先后）；省略时没有。 */
  series?: readonly SeriesView[]
  /** 副价格轴（有序列放在主价格轴另一边的价格轴上才有）：只管主图那一格。format 是它的数字格式。 */
  secondaryAxis?: { price: PriceScale; format: (value: number) => string }
  /** 带透明度的刻度（淡入淡出）；省略时按当前范围现算、全不透明。price 按窗格分组，secondary 是副价格轴的。 */
  ticks?: {
    price: readonly (readonly FadedPriceTick[])[]
    time: readonly FadedTimeTick[]
    secondary?: readonly FadedPriceTick[]
  }
  /** 刚补进来的历史（序号 < before）还在淡入：盖一层 alpha 的背景色。 */
  reveal?: { before: number; alpha: number }
  /** 现价标签涨跌换色时，旧底色还在淡出（照 OpenMarket 200ms 交叉淡化）。 */
  labelFade?: { from: string; progress: number }
  /** 真实的最新一根。实时 K 线补间时 bars 的最后一根是插值，现价标签的文字与涨跌色仍用真实值。 */
  last?: Bar
  /** 时间刻度的挑选缓存（引擎持有一份，跨帧复用）；省略时现算。 */
  marks?: TimeMarks
  /** 足迹画完的柱的位图（引擎持有一份，跨帧复用）；省略时每帧现画。 */
  footprints?: FootprintCache
  /** 挂在图上的可画层（含内置的），按挂上的先后画。 */
  primitives?: readonly ChartPrimitive[]
  /** 动画时钟（performance.now）；省略时用 now。 */
  clock?: number
  /**
   * 引擎自己摆在图上、此刻看得见的 DOM 按钮（导航按钮组、回到最新）的矩形，相对图表左上角的 CSS 像素。
   * 它们盖在画布上面，可画层画的临时东西（悬停牌）要躲开它们，跟躲宿主的图例（options.legendBox）是一回事。省略时没有。
   */
  covers?: readonly LegendBox[]
}

export type FadedPriceTick = { price: number; alpha: number }
export type FadedTimeTick = { index: number; label: string; alpha: number }

/** index 为 null 是只有主图价格横线（跨面板悬停同步）；y 是整张图里的坐标（跨窗格），null 是只有竖线。 */
export type Crosshair = { index: number | null; y: number | null }

const TIME_LABEL_DISTANCE = 90
const PRICE_TICK_SPACING = 36

/** 这一帧应该有的刻度（不带淡入淡出）：价格按窗格分组，时间带 K 线时间做键，secondary 是副价格轴的（没有副轴是空的）。 */
export function tickCandidates(frame: Frame): {
  price: number[][]
  time: { index: number; time: number; label: string }[]
  secondary: number[]
} {
  const secondary = frame.secondaryAxis
    ? frame.secondaryAxis.price.ticks(PRICE_TICK_SPACING).map((tick) => tick.price)
    : []
  if (frame.bars.length === 0) return { price: panesOf(frame).map(() => []), time: [], secondary }
  const extent = visibleExtent(frame)
  const marks = frame.marks ?? new TimeMarks()
  // 日线及以上柱的时间戳是交易日的 UTC 0 点，刻度写那一天的日期，不跟显示时区（同十字线，见 crosshairTimeParts）。
  const { timeZone } = frame.options
  marks.sync(
    frame.bars,
    isDayBars(frame.options) ? 'utc' : timeZone,
    frame.options.timeFormat.hours,
    frame.options.localization.locale,
  )
  const { timeFormatter } = frame.options
  const time = marks
    .ticks(extent.from, extent.to, TIME_LABEL_DISTANCE / frame.time.barSpacing)
    .map((tick) => (timeFormatter ? { ...tick, label: timeFormatter(tick.time) } : tick))
  return {
    price: panesOf(frame).map((pane) =>
      paneTable(pane) || pane.collapsed ? [] : pane.price.ticks(PRICE_TICK_SPACING).map((tick) => tick.price),
    ),
    time,
    secondary,
  }
}

/** 这一格画成表格时的表格（指标输出了 table）；不是返回 null。表格的格没有价格刻度、十字线不画横线。 */
export const paneTable = (pane: PaneView): StudyTable | null =>
  pane.studies.find((study) => study.visible && study.output.table)?.output.table ?? null

/** 没给窗格时，整个绘图区是主图一格。 */
export function panesOf(frame: Frame): readonly PaneView[] {
  return (
    frame.panes ?? [
      {
        id: 'main',
        top: 0,
        height: frame.layout.paneHeight,
        price: frame.price,
        format: (value) => frame.price.format(value, frame.precision),
        main: true,
        collapsed: false,
        studies: [],
      },
    ]
  )
}

/** 换成某一格的视角：价格轴是这格的，paneHeight 是这格的高。 */
export function scoped(frame: Frame, pane: PaneView): Frame {
  return { ...frame, price: pane.price, layout: { ...frame.layout, paneHeight: pane.height } }
}

export function visibleExtent(frame: Frame) {
  const { from, to } = frame.time.visibleRange()
  let volume = 0
  for (let index = from; index <= to; index++) volume = Math.max(volume, frame.bars[index]?.volume ?? 0)
  return { from, to, volume }
}

/** 柱宽（设备像素）：K 线、成交量、柱状图共用，照 OpenMarket 的实体宽算法（见 candle.ts）。 */
export function barWidth(frame: Frame, ratio: number = CANDLE.ratio) {
  return candleWidth(frame.time.barSpacing, frame.layout.dpr, ratio)
}

/** 宽 width 的柱子以第 index 根的中线（与 K 线影线同一条，见 candle.ts）居中时的左边。 */
export const barLeft = (frame: Frame, index: number, width: number) =>
  px(frame.time.xOf(index), frame.layout.dpr) + (wickWidth(frame.layout.dpr) % 2) / 2 - width / 2

/**
 * 现价线与现价标签的颜色：colors.lastPrice 给了就用它，没给（null）最新一根涨用涨色、跌用跌色（一字板见 flatTrend，拿不到参考价是中性色）。
 * bars 是整张图的柱，last 是真实的最新一根（实时补间时 bars 的最后一根是插值）。
 */
export function lastPriceColor(options: ChartOptions, bars: readonly Bar[], last?: Bar): string {
  if (options.colors.lastPrice) return options.colors.lastPrice
  const index = bars.length - 1
  const bar = last ?? bars[index]
  const flat = flatTrend(options, bars, index, bar)
  if (flat)
    return flat === 'neutral' ? options.colors.prevClose : flat === 'up' ? options.colors.up : options.colors.down
  const reference = options.candleDirection === 'prevClose' ? (bars[index - 1]?.close ?? bar.open) : bar.open
  return bar.close >= reference ? options.colors.up : options.colors.down
}

/**
 * 只有主序列吃「涨跌怎么判」「美国线外观」「十字星色」这些设置：对比品种、指标的蜡烛 / 美国线画的是别的数据，
 * 用这一份把它们换回默认（开收比较、细线带短横、没有十字星色）再交给 drawCandles / drawOhlcBars。
 */
export function plainSeriesOptions(options: ChartOptions): ChartOptions {
  return {
    ...options,
    candleDirection: 'openClose',
    ohlcBars: { width: null, openTick: true, closeTick: true },
    colors: { ...options.colors, doji: null },
  }
}

export const lastColor = (frame: Frame) => lastPriceColor(frame.options, frame.bars, frame.last)

export const hasLine = (mode: AxisLabelMode) => mode === 'line' || mode === 'both'
export const hasLabel = (mode: AxisLabelMode) => mode === 'label' || mode === 'both'
