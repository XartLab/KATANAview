// SPDX-License-Identifier: AGPL-3.0-only
import type { UpdateKind } from '../model/bars'
import type { PaneChange, PaneInfo, PaneLayout } from '../model/panes'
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
  FillMarker,
  MarkInfo,
  SeriesMarker,
  TimescaleMark,
  TimescaleGroupStyle,
  TradeLink,
  PriceRange,
  VisibleRangeEvent,
} from '../model/types'
import type { PriceLine, PriceLineInput } from '../primitives/price-line'
import type { ChartPrimitive } from '../primitives/primitive'
import type { StudyData, StudyInputsEvent, StudyReadout, StudySpec } from '../studies/types'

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
   * replace 时 back 说往回数几根（0 是最后一根），时间要跟原来那根一样：一笔主动单跨过收柱时，收完的那根还要改（见 tradeBars）。
   */
  update(bar: Bar, kind?: UpdateKind, back?: number): void
  /** 拿掉最右边 count 根（照 lightweight-charts 的 pop）：Line break 暂定的那根线又不成立时用。拿光了等于清空。 */
  pop(count: number): void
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
   * 给 `pane`（窗格 id）就放进主图下面新开的副图（同 id 的序列共用一格，价格轴自己缩放，折叠、最大化、拖高度跟指标的副图一样），拿掉最后一个序列副图跟着收掉。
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
  /**
   * 主图价格轴现在显示的价格范围；还没贴合过（没数据）时 null。拖价格轴、竖直拖图、自动缩放跟着数据挪、被 setVisiblePriceRange
   * 摆过去，只要范围变了（精度到 9 位有效数字）就发一次；摆过去引起的变化不发回来（宿主据此做价格轴联动，不会互相回声）。
   */
  visiblePriceRange(): PriceRange | null
  /** 摆一个价格范围到主图价格轴（别的图同价同高）：直接到位，价格轴转手动；范围不成立什么也不做。 */
  setVisiblePriceRange(range: PriceRange): void
  subscribeVisiblePriceRange(listener: (range: PriceRange) => void): () => void
  /** 主图价格轴现在是不是自动缩放。 */
  autoScale(): boolean
  /**
   * 主图价格轴的自动缩放开 / 关变了就发一次（照 TradingView：手动拖价格轴自动就取消，双击价格轴回到自动）：拖价格轴、竖直拖图、
   * 滚轮拉伸价格轴、`setVisiblePriceRange` 摆范围转成手动，双击价格轴、`resetView()`、`setAutoScale(true)` 回到自动，
   * 宿主用 `applyOptions` 改 `priceScale.autoScale` 也发（宿主拿自己存的值比一下就知道是不是自己引起的）。
   * 最多每帧一次，挂上之后的第一帧不发。
   */
  subscribeAutoScale(listener: (on: boolean) => void): () => void
  scrollBars(bars: number): void
  zoom(factor: number): void
  /** 翻一屏（Page Up / Page Down 用）：正数去更新的，负数去更早的；补间滚过去，连按接着上一次的目标。 */
  scrollPage(direction: -1 | 1): void
  scrollToRealtime(): void
  resetView(): void
  /** 只重置时间坐标：间距和右侧留白复位，价格轴不动（双击时间轴就是它）。 */
  resetTimeScale(): void
  fitContent(): void
  /** 主图价格轴开 / 关自动缩放；开的时候锁着价格与 K 线比例的，重新贴合一次再按新的比例锁上（锁不会被解开）。 */
  setAutoScale(on: boolean): void
  /** 整份替换图上的指标；参数没变的不重算。注册表里没有的 type 忽略（宿主给了 def 的除外）。 */
  setStudies(specs: readonly StudySpec[]): void
  /** 宿主给的指标（StudySpec.def）有了新结果（在别处异步算完的）：让它们重算一次、重画。 */
  refreshStudies(): void
  panes(): readonly PaneInfo[]
  subscribePanes(listener: (panes: readonly PaneInfo[]) => void): () => void
  /**
   * 副图窗格的顺序、折叠与最大化（照 TradingView 的窗格按钮）。顺序就是 setStudies 里副图指标的先后；折叠与最大化按副图指标 id，
   * 用 setPaneLayout 放进来：折叠的格收成一条细条（不画内容，宿主的图例还能贴在上面），最大化的格占满，其余格（含主图）收成细条，
   * 还原后各格自己的折叠还在。id 不认识的先留着，指标建出来就生效。主图自己不能折叠。
   * 图上的按钮由选项 `buttons.pane` 决定显示不显示；点了按钮图先改，再经 subscribePaneChanges 告诉宿主，宿主存下来，
   * 下次 setStudies / setPaneLayout 原样放回来（放回来的跟图上一样时什么也不变）。
   */
  paneLayout(): PaneLayout
  /** 放进折叠与最大化；不发 subscribePaneChanges。 */
  setPaneLayout(layout: PaneLayout): void
  /** 副图上移（-1）/ 下移（1）一格，跟点按钮一样；已经在头 / 尾、不是副图什么也不做。 */
  movePane(id: string, delta: -1 | 1): void
  /**
   * 窗格改了：move 是副图跟相邻的一格换了位（宿主把指标的先后存成这样）；layout 是新的折叠与最大化。
   * 只有在图上点按钮或调 movePane 才发；宿主自己 setStudies、setPaneLayout 放进来的不发。
   */
  subscribePaneChanges(listener: (change: PaneChange) => void): () => void
  /** index 为 null 时读最新一根。 */
  studyReadout(index: number | null): StudyReadout[]
  /** 图上看得见的指标每条线在每根 K 线上的原值（导出数据用），不做图例上的缩写；见 StudyData。 */
  studyData(): StudyData[]
  /** 在图上直接改了指标参数（拖表格副图的行名排序）：宿主把 inputs 并进那个指标的参数，再 setStudies。 */
  subscribeStudyInputs(listener: (event: StudyInputsEvent) => void): () => void
  /**
   * 跟着时钟走的指标（clock: 'minute'，量比的盘中折算）到了整分、按新的「现在」重算过了：读数可能变了（值、「折算中 · 已过 N 分钟」），
   * 宿主重读 studyReadout 刷新图例。图上有这类指标时引擎自己按图表时钟（setNow）的整分排，不靠新行情、操作或倒计时；没有就不发。
   */
  subscribeStudyClock(listener: () => void): () => void
  /**
   * 这张图的「现在」：十字线时间标签下面那行小字（「5 天 8 小时前」）拿它当基准，倒计时也用它。省略或 null 是墙上时间（`Date.now()`）；
   * 回放时宿主给回放时刻，不然回放里写的是离真实时钟多久。每次出帧都调一次，所以要便宜、要返回毫秒 epoch。
   */
  setNow(source: (() => number) | null): void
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
  /**
   * 图表里 (x, y)（坐标同 regionAt）处命中的可画层的 id（价格线给了 id 的、标签条的 ✕ 是「id:close」），宿主在右键菜单里按它认出
   * 点的是哪条线；不在绘图区、没命中是 null。命中看的是上一帧画出来的位置。
   */
  hitAt(x: number, y: number): string | null
  /** 可见范围：左右边缘的逻辑序号；没有数据时 null。 */
  visibleLogicalRange(): { from: number; to: number } | null
  setVisibleLogicalRange(range: { from: number; to: number }): void
  /**
   * 把现在的可见逻辑范围钉住：之后图的宽度变了（宿主在旁边开了一栏把它挤窄），首根和末根 K 线不变，改的是柱宽。
   * 返回放开它的函数；不放开会一直钉着（之后拖动、缩放照常，只是窗口再变宽变窄也会把范围写回去）。没有数据时什么也不做。
   */
  holdVisibleRange(): () => void
  /** 可见范围：第一根、最后一根可见 K 线的开盘时间；没有数据时 null。 */
  visibleTimeRange(): { from: number; to: number } | null
  /** 让第一根到最后一根可见的正好是开盘时间落在 from、to 之间的那些 K 线。 */
  setVisibleTimeRange(range: { from: number; to: number }): void
  subscribeClick(listener: (event: ChartMouseEvent) => void): () => void
  subscribeDblClick(listener: (event: ChartMouseEvent) => void): () => void
  /** 鼠标中键点击（TradingView 里中键点画图删除就靠它）；事件同 subscribeClick。 */
  subscribeMiddleClick(listener: (event: ChartMouseEvent) => void): () => void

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
  /**
   * 成交箭头（照 TradingView 回放交易图上的成交标记）：整份替换。买入向上的箭头在这根 K 线最低价下方、卖出向下的在最高价上方（不压在 K 线上），外侧写 text；
   * 画在成交时间所在的那根 K 线上，不在可见范围的不画。给空数组摘掉全部。
   */
  setFillMarkers(markers: readonly FillMarker[]): void
  /** 按命中箭头的标记 id 取本帧合并的所有标记 id，未画出时为空。 */
  fillMarkerIds(id: string): readonly string[]
  /**
   * 序列标记（#1820，照 Lightweight Charts 的 createSeriesMarkers）：整份替换；挂在 K 线时间上，可悬停出说明、可被单击与右键命中
   * （命中的 id 是 `mark:series:${id}`，用 hitInfo 取说明与价）。
   */
  setSeriesMarkers(markers: readonly SeriesMarker[]): void
  /**
   * 时间轴标记（#2189）：整份替换；画在主图最下面、时间轴正上方的一条 18px 的带里（不挂在 K 线上下），一个标记一个圆或方块，
   * 里面写字，可加一圈外环或画空心，悬停出纯文本说明，可被单击与右键命中（命中的 id 是 `mark:time:${id}`，hitInfo 取说明与时间）。
   * 给空数组摘掉全部。给了 group，挤不下的相邻标记并成一簇（带合计的气泡，命中 `mark:time-group:…`），放大或图变宽自己拆开。
   */
  setTimescaleMarks(marks: readonly TimescaleMark[], group?: TimescaleGroupStyle | null): void
  /** 命中的标记的说明：id 来自 hitAt 或点击事件的 hovered（序列标记与指标形状标注都认）；不认识是 null。 */
  hitInfo(id: string): MarkInfo | null
  /** 一笔交易的连线：整份替换，进场到出场一条虚线，赚涨色亏跌色；空数组摘掉全部。 */
  setTradeLinks(links: readonly TradeLink[]): void
}
