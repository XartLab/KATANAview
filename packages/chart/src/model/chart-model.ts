// SPDX-License-Identifier: AGPL-3.0-only
import { computeStudy, hasSides, needsTrades, studyDef } from '../studies/registry'
import { forcedStudyOutput, paneStudyOutput } from '../studies/overlay-split'
import { studyNoteText, studyPlotTitle } from '../studies/study-labels'
import type { StudyData, StudyDef, StudyOutput, StudyReadout, StudySpec } from '../studies/types'
import { heikinAshi, inferPrecision, normalizeBars, prependBars, updateBarsInPlace, type UpdateKind } from './bars'
import { formatValue } from './format'
import {
  isCollapsed,
  layoutPanes,
  MAIN_STRETCH,
  NO_PANE_LAYOUT,
  STUDY_STRETCH,
  type PaneBox,
  type PaneInfo,
  type PaneLayout,
} from './panes'
import { PriceScale, type PriceScaleOptions, type ScaleMargins } from './price-scale'
import { AddedSeries, DEFAULT_SERIES_OPTIONS, seriesPaneId, type AddedSeriesType, type SeriesOptions } from './series'
import { TimeScale } from './time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type DeepPartial, type ScaleSide } from './types'

// 图表的数据与状态：原始 K 线与显示用的 K 线（平均 K 时是换算后的）、精度、指标实例与输出、窗格（主图 + 每个副图指标一格，
// 照 lightweight-charts 的窗格：伸缩系数分高度、每格自己的价格轴）、时间轴。只有数据与计算，不碰 DOM、画布与动画。

/** tick：算 output 时用的最小价位，变了就重算。 */
/** tick、view：算的时候的最小价位与可见范围（按可见范围算的指标才有，别的是空串），变了就重算。 */
export type StudyState = {
  spec: StudySpec
  def: StudyDef
  key: string
  output: StudyOutput | null
  tick: number
  view: string
}

/** 指标的输出在副图上有没有东西画：线、带、水平线、水平带、背景、表格、副图标签/网格表（强制叠到主图的不算）。 */
export function hasPaneOutput(output: StudyOutput): boolean {
  const pane = paneStudyOutput(output)
  return (
    pane.plots.length > 0 ||
    pane.bands.length > 0 ||
    pane.levels.length > 0 ||
    pane.levelBands.length > 0 ||
    pane.backgrounds !== undefined ||
    pane.table !== undefined ||
    (pane.labels?.length ?? 0) > 0 ||
    (pane.tables?.length ?? 0) > 0
  )
}
/**
 * collapsed：这一格现在收成细条（自己折叠了，或别的格最大化了），layoutPanes 时算好。
 * 副图有两种：放指标的（study 不是 null）和放序列的（series 为真，序列的 options.pane 指到它）；主图两样都不是。
 */
export type PaneState = {
  id: string
  price: PriceScale
  stretch: number
  box: PaneBox
  study: StudyState | null
  series: boolean
  collapsed: boolean
}
export type Extent = { low: number; high: number; margins?: ScaleMargins }
/** 自动缩放时，别的东西（可画层）要求包进某一格价格范围的部分。 */
export type ExtraExtent = (pane: string, from: number, to: number, range: Extent) => void

const STUDY_SCALE: PriceScaleOptions = {
  mode: 'normal',
  inverted: false,
  autoScale: true,
  marginTop: 0.1,
  marginBottom: 0.1,
}
/** 叠加轴（加上的序列给了别的 priceScaleId）：常规坐标、一直自动缩放，上下各留 10%（跟副图一样）。 */
const OVERLAY_SCALE: PriceScaleOptions = STUDY_SCALE
const BAR_PLOTS = new Set(['histogram', 'columns'])
const CLOSE_ONLY = new Set(['line', 'lineMarkers', 'step', 'area', 'baseline', 'columns', 'histogram'])

/** 序列在可见范围里的最低最高（线、面积只看收盘），并进它那个价格轴。 */
function seriesExtent(series: AddedSeries, from: number, to: number, range: Extent) {
  const closeOnly = series.type === 'line' || series.type === 'area'
  for (const { index, bar } of series.points) {
    if (index < from || index > to) continue
    range.low = Math.min(range.low, closeOnly ? bar.close : bar.low)
    range.high = Math.max(range.high, closeOnly ? bar.close : bar.high)
  }
}

/** 可见范围（含未来的逻辑序号）里各条线的最低最高，叠加指标并进主图、副图自己用。 */
function studyExtent(output: StudyOutput, from: number, to: number, range: Extent) {
  for (const plot of output.plots) {
    const offset = plot.offset ?? 0
    for (let target = from; target <= to; target++) {
      const value = plot.values[target - offset]
      if (value === null || value === undefined) continue
      // 蜡烛、美国线按高低包进来。
      const low = plot.ohlc?.low[target - offset] ?? value
      const high = plot.ohlc?.high[target - offset] ?? value
      if (Math.min(value, low) < range.low) range.low = Math.min(value, low)
      if (Math.max(value, high) > range.high) range.high = Math.max(value, high)
    }
    if (BAR_PLOTS.has(plot.kind)) {
      range.low = Math.min(range.low, 0)
      range.high = Math.max(range.high, 0)
    }
  }
}

export class ChartModel {
  options: ChartOptions
  raw: Bar[] = []
  display: Bar[] = []
  precision = 2
  readonly time: TimeScale
  /** 主图价格轴。 */
  readonly price: PriceScale
  readonly mainPane: PaneState
  panes: PaneState[]
  studies: StudyState[] = []
  /** 加上的序列（对比、叠加的品种），按加的先后画；对到主序列的 K 线上，见 model/series.ts。 */
  added: AddedSeries[] = []
  /** 叠加轴：按 priceScaleId，有序列用才有（主价格轴那一边的 id 不在里面，它就是主价格轴）。 */
  readonly overlays = new Map<string, PriceScale>()
  /** 图表的「现在」（毫秒 epoch）：指标的 StudyEnv.now 用它；视图的 setNow 换成宿主给的时钟（回放时刻）。 */
  now: () => number = () => Date.now()
  private paneHeight = 0
  /** 锁定价格与 K 线比例时被锁的比例（见 PriceScale.ratio）；没锁、锁了还没量到时是 null，下一次 fit 量。 */
  private lockedRatio: number | null = null
  /** 宿主放进来的折叠与最大化（按副图指标 id）；指标还没建出来的 id 先留着，建出来就生效。 */
  private layout: PaneLayout = NO_PANE_LAYOUT

  constructor(initial: DeepPartial<ChartOptions>) {
    this.options = mergeOptions(DEFAULT_OPTIONS, initial)
    this.time = new TimeScale(this.options.timeScale)
    this.price = new PriceScale(this.options.priceScale)
    this.price.formatter = this.options.priceFormatter
    this.mainPane = {
      id: 'main',
      price: this.price,
      stretch: MAIN_STRETCH,
      box: { top: 0, height: 0 },
      study: null,
      series: false,
      collapsed: false,
    }
    this.panes = [this.mainPane]
  }

  /** 改选项；restyled：图型或坐标模式变了（外面做交叉淡化）。 */
  applyOptions(patch: DeepPartial<ChartOptions>): { restyled: boolean } {
    const previous = this.options
    this.options = mergeOptions(previous, patch)
    if (patch.timeScale) this.time.setOptions(patch.timeScale)
    if (patch.priceScale) this.price.setOptions(patch.priceScale)
    this.price.formatter = this.options.priceFormatter
    const scale = this.options.priceScale
    // 主价格轴换了边：序列的价格轴 id 指的是哪一边没变，谁是主价格轴、谁是副价格轴跟着换。
    if (scale.side !== previous.priceScale.side) this.syncOverlays()
    // 副价格轴上下留的边距跟主图价格轴一样。
    if (patch.priceScale)
      this.secondaryScale()?.setOptions({ marginTop: scale.marginTop, marginBottom: scale.marginBottom })
    // 锁定比例：刚锁上、或换了坐标（比例的单位变了）就在下一次 fit 重新量。
    if (!scale.lockRatio || scale.mode !== previous.priceScale.mode || !previous.priceScale.lockRatio)
      this.lockedRatio = null
    if (this.options.seriesType !== previous.seriesType || this.options.precision !== previous.precision)
      this.rebuildDisplay()
    return {
      restyled:
        this.options.seriesType !== previous.seriesType ||
        scale.mode !== previous.priceScale.mode ||
        scale.inverted !== previous.priceScale.inverted,
    }
  }

  // —— 数据 ——

  setData(bars: readonly Bar[]) {
    // 手动主轴可能在数据到达前已恢复价格范围；保留它，避免首帧贴合覆盖用户选定的范围。
    for (const pane of this.panes) {
      if (pane !== this.mainPane || pane.price.autoScale || this.options.priceScale.lockRatio) pane.price.resetFit()
    }
    // 换了品种或周期：锁着的比例是上一份数据的价格尺度，重新量。
    this.lockedRatio = null
    for (const scale of this.overlays.values()) scale.resetFit()
    this.raw = normalizeBars(bars)
    this.rebuildDisplay()
    this.dataChanged()
    this.time.setCount(this.raw.length, { prepended: 0 })
    this.time.reset()
  }

  /** 往左补历史，返回实际补了几根。 */
  prependData(bars: readonly Bar[]): number {
    const result = prependBars(this.raw, bars)
    if (result.added === 0) return 0
    this.raw = result.bars
    this.rebuildDisplay()
    this.dataChanged()
    this.time.setCount(this.raw.length, { prepended: result.added })
    return result.added
  }

  update(bar: Bar, kind?: UpdateKind, back?: number): 'append' | 'update' | 'ignored' {
    const result = updateBarsInPlace(this.raw, bar, kind, back)
    if (result === 'ignored') return 'ignored'
    this.rebuildDisplay()
    this.dataChanged()
    if (result === 'append') this.time.setCount(this.raw.length)
    return result
  }

  /** 拿掉最右边 count 根。 */
  pop(count: number) {
    this.raw = this.raw.slice(0, -count)
    this.rebuildDisplay()
    this.dataChanged()
    this.time.setCount(this.raw.length)
  }

  /** 数据或图型变了：重算显示用的 K 线与精度。 */
  private rebuildDisplay() {
    this.display = this.options.seriesType === 'heikinAshi' ? heikinAshi(this.raw) : this.raw
    this.precision = this.options.precision ?? inferPrecision(this.raw)
  }

  /** 数据变了：指标全部标记重算（在下一帧或读数时算），加上的序列重新对到主序列上。 */
  private dataChanged() {
    for (const state of this.studies) state.output = null
    for (const series of this.added) series.realign(this.raw)
  }

  // —— 加上的序列 ——

  addSeries(type: AddedSeriesType, options: Partial<SeriesOptions>): AddedSeries {
    const series = new AddedSeries(type, { ...DEFAULT_SERIES_OPTIONS, ...options })
    series.realign(this.raw)
    this.added = [...this.added, series]
    this.syncOverlays()
    this.syncSeriesPanes()
    return series
  }

  removeSeries(series: AddedSeries) {
    this.added = this.added.filter((item) => item !== series)
    this.syncOverlays()
    this.syncSeriesPanes()
  }

  applySeriesOptions(series: AddedSeries, patch: Partial<SeriesOptions>) {
    series.options = { ...series.options, ...patch }
    series.realign(this.raw)
    this.syncOverlays()
    this.syncSeriesPanes()
  }

  /** 序列放进的副图变了（加、拿掉、换窗格）：窗格跟着重建、重排高度。 */
  private syncSeriesPanes() {
    this.buildPanes()
    this.layoutPanes()
  }

  /** 主价格轴在哪一边，也是序列用这个 priceScaleId 就跟主序列共用主价格轴。 */
  mainSide(): ScaleSide {
    return this.options.priceScale.side
  }

  /** 副价格轴在主价格轴的另一边。 */
  secondarySide(): ScaleSide {
    return this.mainSide() === 'right' ? 'left' : 'right'
  }

  /** 序列画在哪个价格轴上。 */
  scaleOf(series: AddedSeries): PriceScale {
    const pane = seriesPaneId(series.options)
    if (pane !== null) return this.paneById(pane)!.price
    return series.options.priceScaleId === this.mainSide()
      ? this.price
      : this.overlays.get(series.options.priceScaleId)!
  }

  /**
   * 叠加轴与副价格轴跟着序列：有序列用的建出来，没人用的去掉（副价格轴也是，没有序列放在上面就不画，照 TradingView）。
   * 副价格轴是常规坐标、自己缩放，上下边距跟主图价格轴一样；叠加轴见 OVERLAY_SCALE。
   */
  private syncOverlays() {
    const main = this.mainSide()
    const wanted = new Set(
      this.added
        .filter((series) => seriesPaneId(series.options) === null)
        .map((series) => series.options.priceScaleId)
        .filter((id) => id !== main),
    )
    for (const id of this.overlays.keys()) if (!wanted.has(id)) this.overlays.delete(id)
    for (const id of wanted) {
      if (this.overlays.has(id)) continue
      const { marginTop, marginBottom } = this.options.priceScale
      const scale = new PriceScale(
        id === this.secondarySide() ? { ...OVERLAY_SCALE, marginTop, marginBottom } : OVERLAY_SCALE,
      )
      scale.setHeight(this.mainPane.box.height)
      this.overlays.set(id, scale)
    }
  }

  /** 副价格轴（在主价格轴的另一边）；没有序列放在上面时是 null。 */
  secondaryScale(): PriceScale | null {
    return this.overlays.get(this.secondarySide()) ?? null
  }

  /** 副价格轴的数字格式：按放在上面的序列里最多的小数位。 */
  secondaryFormat(): (value: number) => string {
    const side = this.secondarySide()
    const digits = Math.max(
      0,
      ...this.added
        .filter((series) => seriesPaneId(series.options) === null && series.options.priceScaleId === side)
        .map((series) => series.precision),
    )
    return (value) => value.toFixed(digits)
  }

  /**
   * 各序列这一帧画的点（fit 时算）。百分比坐标照 lightweight-charts 的 Percentage 模式（「according the first visible value」）：
   * 跟主序列共用主图价格轴的序列按自己可见的第一个值算百分比，做法是把它的值乘上 主序列基准 / 自己的基准，
   * 换算到主序列的基准上，价格轴、自动缩放、标签就都按主序列的一套算。以 100 为基准同理（各品种的第一个值都记为 100，
   * 照 TradingView：「set it to 100 for all the symbols that you want to compare」）。可见范围里一个都没对上的这一帧不画。
   */
  private prepareSeries(from: number, to: number, base: number) {
    const relative = this.price.relative
    const main = this.mainSide()
    for (const series of this.added) {
      if (!series.options.visible) {
        series.prepare(from, to, null)
        continue
      }
      if (!relative || series.options.priceScaleId !== main || seriesPaneId(series.options) !== null) {
        series.prepare(from, to, 1)
        continue
      }
      const own = series.firstVisible(from, to)
      series.prepare(from, to, own ? base / own : null)
    }
  }

  /** 全部价格轴：各窗格的，加上叠加轴（手势时一起走包络、逐帧一起缓动）。 */
  priceScales(): PriceScale[] {
    return [...this.panes.map((pane) => pane.price), ...this.overlays.values()]
  }

  /**
   * 序列在价格轴上的最新值标签：在主价格轴或副价格轴上、开着 lastValueVisible、算得出最新值的才有（叠加轴没有坐标轴）。
   * 主价格轴是百分比或以 100 为基准的坐标时写那种坐标的值（值已换算到主序列的基准上），别的写价格（按序列自己的精度）。
   */
  seriesLabel(series: AddedSeries): { price: number; text: string; axis: 'primary' | 'secondary' } | null {
    const value = series.lastValue
    const id = series.options.priceScaleId
    const inPane = seriesPaneId(series.options) !== null
    if (
      value === null ||
      !series.options.visible ||
      !series.options.lastValueVisible ||
      (!inPane && id !== this.mainSide() && id !== this.secondarySide())
    )
      return null
    // 副图里是常规坐标，标在副图自己的价格轴（主价格轴那一列）上，写序列自己的价格。
    if (inPane) return { price: value, text: value.toFixed(series.precision), axis: 'primary' }
    if (id === this.secondarySide()) return { price: value, text: value.toFixed(series.precision), axis: 'secondary' }
    return {
      price: value,
      text: this.price.relative
        ? this.price.format(value, this.precision)
        : this.price.formatter
          ? this.price.formatter(value)
          : value.toFixed(series.precision),
      axis: 'primary',
    }
  }

  /** 显示用的最新一根。 */
  last(): Bar | undefined {
    return this.display[this.display.length - 1]
  }

  // —— 指标与窗格 ——

  /** 整份替换图上的指标；参数没变的不重算。注册表里没有的 type 忽略。 */
  setStudies(specs: readonly StudySpec[]) {
    const previous = new Map(this.studies.map((state) => [state.spec.id, state]))
    this.studies = specs.flatMap((spec): StudyState[] => {
      const def = spec.def ?? studyDef(spec.type)
      if (!def) return []
      const key = JSON.stringify([spec.type, def.id, spec.inputs ?? {}])
      const kept = previous.get(spec.id)
      return [
        {
          spec: { ...spec },
          def,
          key,
          output: kept && kept.key === key ? kept.output : null,
          tick: kept?.tick ?? 0,
          view: kept?.view ?? '',
        },
      ]
    })
    this.buildPanes()
    this.layoutPanes()
  }

  /** 宿主给的指标（spec.def）有了新结果：只把它们标成要重算，下次画的时候算。 */
  refreshHostStudies() {
    for (const state of this.studies) if (state.spec.def) state.output = null
  }

  /**
   * 窗格跟着指标和序列走：主图 + 每个占副图的指标一格（studyOwnsPane），按指标的先后，再加上序列要的副图（按序列加的先后，排在指标的后面）；
   * 还在的格保留自己的价格轴与高度。
   */
  private buildPanes() {
    const panes = new Map(this.panes.map((pane) => [pane.id, pane]))
    const owners = this.studies.filter((state) => this.studyOwnsPane(state))
    const taken = new Set(owners.map((state) => state.spec.id))
    const seriesPanes = [...new Set(this.added.flatMap((series) => seriesPaneId(series.options) ?? []))].filter(
      (id) => !taken.has(id),
    )
    this.panes = [
      this.mainPane,
      ...owners.map((state): PaneState => {
        const kept = panes.get(state.spec.id)
        return kept
          ? { ...kept, study: state }
          : {
              id: state.spec.id,
              price: new PriceScale(STUDY_SCALE),
              stretch: STUDY_STRETCH,
              box: { top: 0, height: 0 },
              study: state,
              series: false,
              collapsed: false,
            }
      }),
      ...seriesPanes.map((id): PaneState => {
        const kept = panes.get(id)
        return kept
          ? { ...kept, study: null, series: true }
          : {
              id,
              price: new PriceScale(STUDY_SCALE),
              stretch: STUDY_STRETCH,
              box: { top: 0, height: 0 },
              study: null,
              series: true,
              collapsed: false,
            }
      }),
    ]
  }

  /**
   * 指标占不占一格副图（#1123，照 TradingView：指标关掉全部副图输出后窗格消失，只剩主图上的绘制）：叠加的不占；
   * 不叠加的看这一次的输出（hasPaneOutput）。只在主图上打标记的（成交量异动关掉「副图柱」）不占：窗格收起，图例进主图，
   * 标记照样画在主图上。还没算过的先按占着排，算完不占再收起（ensureStudies）。要逐笔、柱上还没有逐笔时 computeStudy 给的是
   * 空输出，那不是指标关掉了副图：副图照留，图例在那里写缺什么（studyReadout 的 missing），逐笔到了不用再弹出来。
   */
  studyOwnsPane(state: StudyState): boolean {
    if (state.def.overlay) return false
    if (!state.output) return true
    if (needsTrades(state.def, state.spec.inputs) && !state.def.table && !hasSides(this.raw)) return true
    return hasPaneOutput(state.output)
  }

  /** 图表的最小价位（指标按它找相邻的价位）：给了 footprint.tickSize 用它，没给按价格精度。 */
  private tick() {
    return this.options.footprint.tickSize ?? 10 ** -this.precision
  }

  /**
   * 指标没算过、最小价位变了、按可见范围算的指标可见范围变了（平移、缩放）、涨跌色 / 周期 / 品种规则变了，
   * 或跟着时钟走的指标（clock: 'minute'）过了一分钟，就重算。
   */
  ensureStudies() {
    const tick = this.tick()
    const { from, to } = this.time.visibleRange()
    const range = to >= from ? { from, to: Math.min(to, this.raw.length - 1) } : null
    const { colors, intervalMs, dayBars, market } = this.options
    const now = this.now()
    const shared = JSON.stringify([colors.up, colors.down, intervalMs, dayBars, market])
    for (const state of this.studies) {
      const visible = state.def.range === 'visible' ? range : null
      const minute = state.def.clock === 'minute' ? Math.floor(now / 60_000) : ''
      const view = `${visible ? `${visible.from}:${visible.to}` : ''}|${minute}|${shared}`
      if (state.output !== null && state.tick === tick && state.view === view) continue
      state.output = computeStudy(state.def, this.raw, state.spec.inputs, {
        tick,
        visible,
        colors: { up: colors.up, down: colors.down },
        intervalMs,
        dayBars,
        market,
        now,
      })
      state.tick = tick
      state.view = view
    }
    // 算完占副图的指标跟现在有窗格的对不上了（#1123：关掉了副图输出、又打开）：窗格跟着重建、重排高度。
    // 跟现有的窗格比，不跟算之前比：每来一笔输出都清空重算，算之前一律按占着算，比那个会每笔都重建一遍。
    const wanted = this.studies.filter((state) => this.studyOwnsPane(state)).map((state) => state.spec.id)
    const shown = this.panes.filter((pane) => pane.study).map((pane) => pane.id)
    if (wanted.length !== shown.length || wanted.some((id, index) => id !== shown[index])) {
      this.buildPanes()
      this.layoutPanes()
    }
  }

  /** 最大化的那一格的 id；指标已经没有了（id 不认识）是 null。 */
  private maximizedId(): string | null {
    const id = this.layout.maximized
    return id !== null && this.panes.some((pane) => pane !== this.mainPane && pane.id === id) ? id : null
  }

  /** 现在的折叠与最大化（宿主放进来的；最大化的指标已经没有时按没有最大化算）。 */
  paneLayout(): PaneLayout {
    return { collapsed: this.layout.collapsed, maximized: this.maximizedId() }
  }

  /** 宿主把存下来的折叠与最大化放进来；id 不认识的先留着。 */
  setPaneLayout(layout: PaneLayout) {
    this.layout = { collapsed: [...layout.collapsed], maximized: layout.maximized }
    this.layoutPanes()
  }

  /**
   * 副图上移（-1）、下移（1）一格：跟相邻的那一格换位（指标在 studies 里的位置也换，叠加指标的先后不动）。
   * 已经在头 / 尾返回 null，否则返回换位的那一格的 id。高度跟着各自的格走。
   */
  movePane(id: string, delta: -1 | 1): string | null {
    const subs = this.panes.filter((pane) => pane.study)
    const at = subs.findIndex((pane) => pane.id === id)
    if (at < 0) return null
    const over = subs[at + delta]
    if (!over) return null
    const from = this.studies.findIndex((state) => state.spec.id === id)
    const to = this.studies.findIndex((state) => state.spec.id === over.id)
    ;[this.studies[from], this.studies[to]] = [this.studies[to], this.studies[from]]
    this.buildPanes()
    this.layoutPanes()
    return over.id
  }

  /** 按伸缩系数把 height（全部窗格的总高，不含时间轴）分给各格；不给 height 时用上次的。收成细条的格不参与分配。 */
  layoutPanes(height = this.paneHeight) {
    this.paneHeight = height
    const layout = this.paneLayout()
    // 主图自己不能折叠，只在别的格最大化时跟着收起。
    for (const pane of this.panes)
      pane.collapsed = (pane !== this.mainPane || layout.maximized !== null) && isCollapsed(layout, pane.id)
    const boxes = layoutPanes(
      this.panes.map((pane) => pane.stretch),
      height,
      this.panes.map((pane) => pane.collapsed),
    )
    this.panes.forEach((pane, index) => {
      pane.box = boxes[index]
      pane.price.setHeight(pane.box.height)
    })
    for (const scale of this.overlays.values()) scale.setHeight(this.mainPane.box.height)
  }

  setStretches(stretches: readonly number[]) {
    stretches.forEach((stretch, index) => {
      if (this.panes[index]) this.panes[index].stretch = stretch
    })
    this.layoutPanes()
  }

  resetStretches() {
    for (const pane of this.panes) pane.stretch = pane === this.mainPane ? MAIN_STRETCH : STUDY_STRETCH
    this.layoutPanes()
  }

  boxes(): PaneBox[] {
    return this.panes.map((pane) => pane.box)
  }

  paneById(id = 'main'): PaneState | null {
    return this.panes.find((pane) => pane.id === id) ?? null
  }

  /** left：绘图区左边离图表左边多远（左价格轴的宽，视图量的）。 */
  paneInfo(left: number, right: number): PaneInfo[] {
    const maximized = this.maximizedId()
    const studies = this.panes.filter((pane) => pane.study)
    return this.panes.map((pane) => ({
      id: pane.id,
      top: pane.box.top,
      height: pane.box.height,
      left,
      right,
      collapsed: pane.collapsed,
      maximized: pane.id === maximized,
      up: studies.indexOf(pane) > 0,
      down: studies.indexOf(pane) >= 0 && studies.indexOf(pane) < studies.length - 1,
    }))
  }

  studyPrecision(state: StudyState): number {
    return state.def.precision ?? this.precision
  }

  /** 这格价格轴的数字格式：主图按价格精度，副图按指标精度、大数缩写，指标给了单位（StudyDef.unit）就接在后面。 */
  paneFormat(pane: PaneState): (value: number) => string {
    const study = pane.study
    if (pane.series) {
      const digits = Math.max(
        0,
        ...this.added.filter((series) => seriesPaneId(series.options) === pane.id).map((series) => series.precision),
      )
      return (value) => value.toFixed(digits)
    }
    if (!study) return (value) => this.price.format(value, this.precision)
    const unit = study.def.unit ?? ''
    return (value) => formatValue(value, this.studyPrecision(study)) + unit
  }

  /**
   * 各格价格轴贴合可见范围：bars 是这一帧画的 K 线（实时补间时最后一根是插值），paneWidth 决定右边看得到多远的未来（指标的云）。
   * extra 让可画层把自己要的价格范围并进来。
   */
  fit(bars: readonly Bar[], how: 'snap' | 'ease', paneWidth: number, extra: ExtraExtent) {
    const { from, to } = this.time.visibleRange()
    if (to < from) return
    const future = Math.ceil(this.time.indexAt(paneWidth) - 0.5)
    const closeOnly = CLOSE_ONLY.has(this.options.seriesType)
    // 只按主图缩放（TradingView 的 Scale price chart only）：主图价格轴的范围只看主序列，别的都不并进来。
    const { mainOnly } = this.options.priceScale
    const range: Extent = { low: Infinity, high: -Infinity }
    for (let index = from; index <= to; index++) {
      const bar = bars[index]
      range.high = Math.max(range.high, closeOnly ? bar.close : bar.high)
      range.low = Math.min(range.low, closeOnly ? bar.close : bar.low)
    }
    // 从零线起的柱：零线一定在范围里（全是正的也从 0 画起）。
    if (this.options.seriesType === 'histogram') {
      range.high = Math.max(range.high, 0)
      range.low = Math.min(range.low, 0)
    }
    if (!mainOnly)
      for (const state of this.studies) {
        if (state.spec.visible === false || !state.output) continue
        if (state.def.overlay) studyExtent(state.output, from, future, range)
        else {
          const forced = forcedStudyOutput(state.output)
          if (forced) studyExtent(forced, from, future, range)
        }
      }
    const base = this.display[from].close
    this.prepareSeries(from, to, base)
    // 跟主序列共用主图价格轴的序列并进主图的范围；叠加轴各算各的。
    const overlays = new Map<string, Extent>()
    const main = this.mainSide()
    for (const series of this.added) {
      if (!series.options.visible || seriesPaneId(series.options) !== null) continue
      const id = series.options.priceScaleId
      if (id === main) {
        if (!mainOnly) seriesExtent(series, from, to, range)
        continue
      }
      const own = overlays.get(id) ?? { low: Infinity, high: -Infinity }
      seriesExtent(series, from, to, own)
      overlays.set(id, own)
    }
    if (!mainOnly) extra('main', from, to, range)
    this.fitMain(range, base, how)
    for (const [id, own] of overlays)
      if (Number.isFinite(own.low) && Number.isFinite(own.high))
        this.overlays.get(id)!.autoFit(own.low, own.high, own.low, how)
    for (const pane of this.panes) {
      if (!pane.series) continue
      const own: Extent = { low: Infinity, high: -Infinity }
      for (const series of this.added)
        if (series.options.visible && seriesPaneId(series.options) === pane.id) seriesExtent(series, from, to, own)
      extra(pane.id, from, to, own)
      if (Number.isFinite(own.low) && Number.isFinite(own.high))
        pane.price.autoFit(own.low, own.high, own.low, how, false, own.margins)
    }
    for (const pane of this.panes) {
      // 画成表格的格没有价格轴可言，不缩放。
      if (!pane.study?.output || pane.study.output.table) continue
      const own: Extent = { low: Infinity, high: -Infinity }
      if (pane.study.spec.visible !== false) {
        const paneOutput = paneStudyOutput(pane.study.output)
        studyExtent(paneOutput, from, future, own)
        for (const level of paneOutput.levels) {
          if (level.fit === false) continue
          own.low = Math.min(own.low, level.value)
          own.high = Math.max(own.high, level.value)
        }
        for (const label of paneOutput.labels ?? []) {
          if (label.yloc !== 'price' || label.y === null || label.y === undefined || !Number.isFinite(label.y)) continue
          if (label.index < from || label.index > future) continue
          own.low = Math.min(own.low, label.y)
          own.high = Math.max(own.high, label.y)
        }
      }
      extra(pane.id, from, to, own)
      if (Number.isFinite(own.low) && Number.isFinite(own.high))
        pane.price.autoFit(own.low, own.high, own.low, how, false, own.margins)
    }
  }

  /**
   * 主图价格轴贴合。锁定价格与 K 线比例时（照 TradingView 的 Lock price to bar ratio）不自动贴合：锁上那一刻的比例被记下
   * （没贴合过的先贴合一次再记），之后每次按现在的 K 线间距重定范围，所以缩放时间轴价格轴跟着伸缩、平移与竖直拖图不影响比例。
   * 行为按 FYERS 帮助页对同一选项的描述（「locks the proportion between price movement on the Y-axis and time on the X-axis」，
   * 2026-10-10 读自 support.fyers.in）；TradingView 自己的帮助中心只列了选项名（「price to bar ratio lock」），没写行为。
   */
  private fitMain(range: Extent, base: number, how: 'snap' | 'ease') {
    const scale = this.price
    if (!this.options.priceScale.lockRatio) {
      this.lockedRatio = null
      // 重载时可能只恢复了手动开关。没有范围先按可见 K 线贴合一次，保留手动状态。
      scale.autoFit(range.low, range.high, base, how, !scale.isFitted, range.margins)
      return
    }
    // 主图收成细条（别的格最大化了）时量不出有意义的比例（高度只有细条那么高），先照常贴合，等展开了再记。
    if (this.mainPane.collapsed && this.lockedRatio === null) {
      scale.autoFit(range.low, range.high, base, how)
      return
    }
    const spacing = this.time.barSpacing
    if (this.lockedRatio === null) {
      if (scale.isFitted) scale.autoFit(range.low, range.high, base, how)
      else scale.autoFit(range.low, range.high, base, 'snap', true)
      this.lockedRatio = scale.ratio(spacing)
    } else scale.autoFit(range.low, range.high, base, how)
    scale.holdRatio(this.lockedRatio, spacing)
  }

  /** 拖价格轴、滚轮拉伸某一格：锁着比例时，主图这一格拉伸的就是被锁的比例（时间轴缩放之后照新比例走）。 */
  stretchPane(index: number, factor: number) {
    const pane = this.panes[index]
    if (!pane) return
    pane.price.stretch(factor)
    if (pane === this.mainPane && this.lockedRatio !== null) this.lockedRatio = pane.price.ratio(this.time.barSpacing)
  }

  /** 双击价格轴、重置视图：回到自动缩放；主图锁着比例时重新贴合一次再锁（锁不被解开）。 */
  resetPane(index: number) {
    const pane = this.panes[index]
    if (!pane) return
    if (pane === this.mainPane && this.options.priceScale.lockRatio) {
      pane.price.resetFit()
      this.lockedRatio = null
    } else pane.price.setOptions({ autoScale: true })
  }

  resetPanes() {
    this.panes.forEach((_, index) => this.resetPane(index))
  }

  /** 某一根上各指标的读数（图例用）；index 为 null 时读最新一根。 */
  studyReadout(index: number | null): StudyReadout[] {
    this.ensureStudies()
    const at = index ?? this.raw.length - 1
    return this.studies.map((state) => {
      const output = state.output!
      const digits = this.studyPrecision(state)
      // 叠加在主图的跟价格一样显示全数；副图的大数缩写。
      const unit = state.def.unit ?? ''
      const format = state.def.overlay
        ? (value: number) => value.toFixed(digits)
        : (value: number) => formatValue(value, digits) + unit
      const hud = state.spec.visible === false ? null : (output.hud?.[at] ?? null)
      return {
        id: state.spec.id,
        pane: this.studyOwnsPane(state) ? state.spec.id : 'main',
        missing:
          needsTrades(state.def, state.spec.inputs) && this.raw.length > 0 && !hasSides(this.raw) ? 'trades' : null,
        hud: hud?.titleId
          ? { ...hud, title: this.options.localization.labels?.(hud.titleId, hud.titleValues) ?? hud.title }
          : hud,
        note:
          state.spec.visible === false
            ? null
            : studyNoteText(this.options.localization.labels, state.def.id, output.notes?.[at]),
        values: output.plots.map((plot) => {
          const k = at - (plot.offset ?? 0)
          const value = plot.values[k] ?? null
          const text =
            value === null
              ? '—'
              : !state.def.overlay && plot.forceOverlay
                ? value.toFixed(this.precision)
                : format(value)
          return {
            key: plot.key,
            title: studyPlotTitle(this.options.localization.labels, state.def.id, plot),
            color: plot.colors?.[k] ?? plot.color,
            text,
          }
        }),
      }
    })
  }

  /** 图上看得见的指标每条线在每根 K 线上的原值（导出数据用）；隐藏的指标（visible: false）不在里面。 */
  studyData(): StudyData[] {
    this.ensureStudies()
    const count = this.raw.length
    return this.studies
      .filter((state) => state.spec.visible !== false)
      .map((state) => ({
        id: state.spec.id,
        pane: this.studyOwnsPane(state) ? state.spec.id : 'main',
        precision: this.studyPrecision(state),
        plots: state.output!.plots.map((plot) => {
          const offset = plot.offset ?? 0
          return {
            key: plot.key,
            title: studyPlotTitle(this.options.localization.labels, state.def.id, plot),
            values: Array.from({ length: count }, (_, index) => plot.values[index - offset] ?? null),
          }
        }),
      }))
  }
}
