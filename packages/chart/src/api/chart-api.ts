import type { UpdateKind } from '../model/bars'
import type { PaneInfo } from '../model/panes'
import type { AddedSeriesType, SeriesOptions } from '../model/series'
import type {
  Bar,
  BidAsk,
  ChartMouseEvent,
  ChartOptions,
  ChartRegion,
  CrosshairEvent,
  DeepPartial,
  ExternalCrosshair,
  VisibleRangeEvent,
} from '../model/types'
import type { PriceLine, PriceLineInput } from '../primitives/price-line'
import type { ChartPrimitive } from '../primitives/primitive'
import type { StudyInputsEvent, StudyReadout, StudySpec } from '../studies/types'

// 图表的公开接口（照 lightweight-charts 的 IChartApi，只参考设计不抄代码）。宿主应用只经它驱动引擎。

/**
 * 一个序列的数据（照 lightweight-charts 的 ISeriesApi 的数据部分）。主序列由 chart.mainSeries() 给：时间轴按它排（照 TradingView，
 * 主序列定时间轴），指标、足迹、TPO、Order Flow 都按它算。
 */
export type SeriesDataApi = {
  /** 整份替换（换品种、换周期）。 */
  setData(bars: readonly Bar[]): void
  /** 往左补历史，返回实际补了几根。 */
  prependData(bars: readonly Bar[]): number
  /**
   * 实时更新：kind 不给时按时间认（同一时间改最后一根，更晚的新开一根，照 lightweight-charts）；非时间柱几根可以同一时间开，
   * 由调用方说明是新开一根（append）还是改最后一根（replace）。比最后一根早的忽略。
   */
  update(bar: Bar, kind?: UpdateKind): void
  bars(): readonly Bar[]
}

/**
 * 加上的序列（对比、叠加的品种）：数据接口跟主序列一样，K 线按时间对到主序列的 K 线上（照 TradingView，主序列定时间轴；
 * 落在主序列同一根里的几根并成一根，早于主序列第一根的不显示）。
 */
export type SeriesApi = SeriesDataApi & {
  applyOptions(patch: Partial<SeriesOptions>): void
  options(): SeriesOptions
  /** 主序列第 index 根那里这个序列的 K 线（对齐后的，几根并成的那根；值是原价，不是百分比）；没对上是 null。宿主的图例用。 */
  barAt(index: number): Bar | null
  /** 从图上拿掉；拿掉后再调别的不做事。 */
  remove(): void
}

export type ChartApi = {
  readonly element: HTMLElement
  /** 主序列：数据从这里给。 */
  mainSeries(): SeriesDataApi
  /**
   * 加一个序列（照 lightweight-charts 的 addSeries）：画在主图上、主序列之上。priceScaleId 默认 'right'，跟主序列共用主图价格轴；
   * 主图价格轴是百分比坐标时各序列按自己可见的第一个值算百分比（照 TradingView 的「比较」）。给别的 id 就放在叠加轴上。
   */
  addSeries(type: AddedSeriesType, options?: Partial<SeriesOptions>): SeriesApi
  applyOptions(patch: DeepPartial<ChartOptions>): void
  options(): ChartOptions
  subscribeCrosshair(listener: (event: CrosshairEvent) => void): () => void
  /**
   * 摆一条宿主给的十字线（同组别的图的光标）：time 要正好是某根 K 线的开盘时间，对不上现有的柱就不画；price 给了就连价格横线
   * 一起画（只在主图里，不在主图可见范围内只画竖线），不给只画竖线与时间标签。null 摘掉。摆上去就是这张图现在的十字线
   * （光标这时在图上也让位）；指针在这张图上一动（移动、拖、滚轮、动到坐标轴上）
   * 就摘掉它，不留着等光标走了再露出来，要标记的得重新摆。滚动、缩放、补历史、数据更新不摘，它按时间记，仍对着原来那根柱。
   * 摆一条、摘一条的用法照 lightweight-charts 的 setCrosshairPosition / clearCrosshairPosition；指针优先的规则是我们自己定的。
   * 订阅十字线的人收到的事件带 external: true（图例照样跟着走），宿主别把它再发出去。
   */
  setCrosshair(position: ExternalCrosshair | null): void
  subscribeVisibleRange(listener: (event: VisibleRangeEvent) => void): () => void
  scrollBars(bars: number): void
  zoom(factor: number): void
  scrollToRealtime(): void
  resetView(): void
  fitContent(): void
  /** 主图价格轴开 / 关自动缩放；开的时候锁着价格与 K 线比例的，重新贴合一次再按新的比例锁上（锁不会被解开）。 */
  setAutoScale(on: boolean): void
  /** 整份替换图上的指标；参数没变的不重算。注册表里没有的 type 忽略。 */
  setStudies(specs: readonly StudySpec[]): void
  panes(): readonly PaneInfo[]
  subscribePanes(listener: (panes: readonly PaneInfo[]) => void): () => void
  /** index 为 null 时读最新一根。 */
  studyReadout(index: number | null): StudyReadout[]
  /** 在图上直接改了指标参数（拖表格副图的行名排序）：宿主把 inputs 并进那个指标的参数，再 setStudies。 */
  subscribeStudyInputs(listener: (event: StudyInputsEvent) => void): () => void
  screenshot(): HTMLCanvasElement
  remove(): void

  // 坐标与范围（照 lightweight-charts）：y 相对窗格顶边，x 相对图表左边，单位 CSS 像素；逻辑序号可带小数、可超出数据（未来区域）。
  /** 价格 → 窗格里的 y；pane 默认主图，没有这格返回 null。 */
  priceToCoordinate(price: number, pane?: string): number | null
  coordinateToPrice(y: number, pane?: string): number | null
  logicalToCoordinate(logical: number): number
  coordinateToLogical(x: number): number
  /** 时间要正好是某根 K 线的开盘时间才有坐标，否则 null。 */
  timeToCoordinate(time: number): number | null
  /** x 处那根 K 线的开盘时间；那里没有 K 线返回 null。 */
  coordinateToTime(x: number): number | null
  /** 图表里 (x, y)（CSS 像素，x 相对图表左边、y 相对图表顶边）落在哪：绘图区、价格轴（哪一边、哪一格）、时间轴等。 */
  regionAt(x: number, y: number): ChartRegion
  /** 可见范围：左右边缘的逻辑序号；没有数据时 null。 */
  visibleLogicalRange(): { from: number; to: number } | null
  setVisibleLogicalRange(range: { from: number; to: number }): void
  /** 可见范围：第一根、最后一根可见 K 线的开盘时间；没有数据时 null。 */
  visibleTimeRange(): { from: number; to: number } | null
  /** 让第一根到最后一根可见的正好是开盘时间落在 from、to 之间的那些 K 线。 */
  setVisibleTimeRange(range: { from: number; to: number }): void
  subscribeClick(listener: (event: ChartMouseEvent) => void): () => void
  subscribeDblClick(listener: (event: ChartMouseEvent) => void): () => void

  /** 挂一个可画层（见 primitives/primitive.ts），返回摘掉它的函数。 */
  attachPrimitive(primitive: ChartPrimitive): () => void
  /** 加一条价格线（委托、持仓、告警等），返回可改、可删的句柄。 */
  createPriceLine(options: PriceLineInput): PriceLine
  /**
   * 买一、卖一（照 TradingView 的 Bid and Ask lines / labels）：线与价格轴标签由选项 `bidAsk` 决定画不画，价格从这里给，
   * 每次给的是当下的最优买卖价。某一侧是 null 就不画那一侧，整个 null（断线、没有盘口）两条都不画——不拿现价顶。
   */
  setBidAsk(quote: BidAsk | null): void
  /** 现在图上持有的买一、卖一；没有时 null。 */
  bidAsk(): BidAsk | null
}
