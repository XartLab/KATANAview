// SPDX-License-Identifier: AGPL-3.0-only
import { indexOfTime } from '../model/bars'
import type { ChartModel, Extent } from '../model/chart-model'
import { snapPrice } from '../model/crosshair-snap'
import {
  paneAt,
  toggleCollapsed,
  toggleMaximized,
  type PaneChange,
  type PaneInfo,
  type PaneLayout,
} from '../model/panes'
import { TimeMarks } from '../model/time-ticks'
import { FootprintCache } from '../render/footprint'
import type {
  Bar,
  ChartMouseEvent,
  ChartRegion,
  CrosshairEvent,
  ExternalCrosshair,
  MarkInfo,
  PriceRange,
  VisibleRangeEvent,
} from '../model/types'
import { seriesPaneId } from '../model/series'
import { approach, Fader, Fling, frameDt, MOTION, Tween } from '../motion/motion'
import { builtinPrimitives } from '../primitives/builtins'
import type { ChartPrimitive } from '../primitives/primitive'
import { tableRowsPrimitive } from '../primitives/table-rows'
import {
  hasLabel,
  lastPriceColor,
  tickCandidates,
  type Crosshair,
  type Frame,
  type Layout,
  type PaneView,
  type SeriesView,
} from '../render/frame'
import { drawMain } from '../render/main-layer'
import { drawOverlay } from '../render/overlay-layer'
import { axisWidthFor, pillFont, studyLabelName } from '../render/price-labels'
import { forcedStudyOutput, paneStudyOutput } from '../studies/overlay-split'
import { localizeOutput } from '../studies/study-labels'
import { emptyOutput, type StudyInputsEvent } from '../studies/types'
import { paneCursor } from './cursors'
import { trackEngagement } from './engagement'
import { attachInteraction } from './interaction'
import { chartLabel, type ChartLabelId } from '../model/labels'
import { createLatestButton } from './latest-button'
import { createNavButtons, NAV_GAP, NAV_INSET, NAV_ZOOM } from './nav-buttons'
import { createPaneButtons } from './pane-buttons'
import { createStudyClock } from './study-clock'
import { createSurface, type DeviceSize } from './surface'

// 图表的视图：DOM 与两层画布、逐帧绘制、动效、十字线、事件。两层画布（主层 + 十字线层），按设备像素比清晰绘制；
// 只有十字线动时只重画上层。动效照 OpenMarket（参数见 motion.ts）：拖动惯性、以最新 K 线为锚的滚轮缩放缓动、价格轴自动缩放缓动、
// 实时 K 线补间、刻度淡入淡出、补历史淡入、现价标签换色、线类图脉冲、换图型交叉淡化、程序滚动补间。
// 只在有东西在动时逐帧画，停下就不画。数据与计算在 ChartModel，输入处理在 interaction.ts。

const AXIS_HEIGHT = 28
const MIN_AXIS_WIDTH = 56
/** 导航按钮向左 / 右滚一次滚可见宽度的几分之几。 */
const NAV_SCROLL = 0.25
/** 触控板横滑停下后，价格轴的包络再多保持多久（毫秒）：横滑的事件是一阵一阵来的，中间不松开。 */
const WHEEL_PAN_HOLD_MS = 200

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const lerpBar = (from: Bar, to: Bar, t: number): Bar => ({
  ...to,
  open: lerp(from.open, to.open, t),
  high: lerp(from.high, to.high, t),
  low: lerp(from.low, to.low, t),
  close: lerp(from.close, to.close, t),
  volume: lerp(from.volume, to.volume, t),
})

export type ChartView = {
  readonly element: HTMLElement
  invalidate(mainLayer?: boolean): void
  /** 用户或程序接手视图：惯性与程序滚动都停（最新的意图优先）。 */
  stopMotion(): void
  cancelZoom(): void
  /** 缩放：只定目标间距，逐帧以最新 K 线为锚追过去。 */
  zoomTo(spacing: number): void
  /** 当前要缩放到的间距（缩放动画中是目标值）。 */
  zoomBase(): number
  /** 复位视图：间距和右侧留白都补间回默认。 */
  animateReset(): void
  /** 重置视图（导航按钮、右键菜单、Alt+R）：复位间距与右侧留白，各格价格轴回自动缩放。 */
  resetView(): void
  /** 只重置时间坐标（双击时间轴、时间轴右键菜单的「重置时间坐标」）：间距和右侧留白补间回默认，价格轴不动。 */
  resetTimeScale(): void
  scrollToLatest(): void
  /** 翻一屏（Page Up / Page Down）：正数去更新的，负数去更早的；留 1 根重叠，滚到头就停在头。 */
  scrollPage(direction: -1 | 1): void
  /** 这一帧画的最新一根（实时补间时是插值）。 */
  shownLast(): Bar | undefined
  dataReset(): void
  dataPrepended(added: number): void
  /** previous：同一根被更新时，更新前画着的那根（1 秒周期据此补间）。 */
  dataUpdated(previous: Bar | undefined): void
  optionsChanged(restyled: boolean, colors: boolean, labels: boolean): void
  /** 指标换了：能拖行排序的表格副图各挂上拖动用的可画层。 */
  studiesChanged(): void
  attachPrimitive(primitive: ChartPrimitive): () => void
  subscribeStudyInputs(listener: (event: StudyInputsEvent) => void): () => void
  subscribeStudyClock(listener: () => void): () => void
  subscribeCrosshair(listener: (event: CrosshairEvent) => void): () => void
  /** 摆宿主给的十字线（null 摘掉）：摆上就是这张图现在的十字线（顶掉光标的）；光标在这张图上一动就摘掉。 */
  setCrosshair(position: ExternalCrosshair | null): void
  subscribeVisibleRange(listener: (event: VisibleRangeEvent) => void): () => void
  /** 主图价格轴现在显示的价格范围；没贴合过是 null。 */
  visiblePriceRange(): PriceRange | null
  /** 摆价格范围到主图价格轴（转手动）；摆过去引起的变化不发 subscribeVisiblePriceRange。 */
  setVisiblePriceRange(range: PriceRange): void
  subscribeVisiblePriceRange(listener: (range: PriceRange) => void): () => void
  /** 主图价格轴现在是不是自动缩放。 */
  autoScale(): boolean
  subscribeAutoScale(listener: (on: boolean) => void): () => void
  /** 各格的位置，带绘图区左边（左价格轴的宽）。 */
  paneInfo(): PaneInfo[]
  /** 图表里 (x, y)（CSS 像素，x 相对图表左边、y 相对图表顶边）落在哪。 */
  regionAt(x: number, y: number): ChartRegion
  /** 图表里 (x, y)（同 regionAt）处命中的可画层的 id；不在绘图区或没命中是 null。 */
  hitAt(x: number, y: number): string | null
  /** 命中的标记的说明（悬停那句话、挂告警的价、所在那根的时间）；id 来自 hitAt 或点击事件的 hovered，不认识是 null。 */
  hitInfo(id: string): MarkInfo | null
  subscribePanes(listener: (panes: readonly PaneInfo[]) => void): () => void
  /** 现在的折叠与最大化。 */
  paneLayout(): PaneLayout
  /** 宿主把存下来的折叠与最大化放进来（不发 subscribePaneChanges）。 */
  setPaneLayout(layout: PaneLayout): void
  /** 副图上移（-1）/ 下移（1）一格，跟点按钮一样；已经在头 / 尾什么也不做。 */
  movePane(id: string, delta: -1 | 1): void
  /** 在图上点窗格按钮改了窗格（见 PaneChange）。 */
  subscribePaneChanges(listener: (change: PaneChange) => void): () => void
  subscribeClick(listener: (event: ChartMouseEvent) => void): () => void
  subscribeDblClick(listener: (event: ChartMouseEvent) => void): () => void
  subscribeMiddleClick(listener: (event: ChartMouseEvent) => void): () => void
  setNow(source: (() => number) | null): void
  screenshot(): HTMLCanvasElement
  remove(): void
}

export function createChartView(container: HTMLElement, model: ChartModel): ChartView {
  const { time } = model
  const layout: Layout = {
    width: 0,
    height: 0,
    paneWidth: 0,
    paneHeight: 0,
    axisWidth: MIN_AXIS_WIDTH,
    axisHeight: AXIS_HEIGHT,
    leftWidth: 0,
    dpr: 1,
  }
  /** 图上光标的十字线。 */
  let crosshair: Crosshair | null = null
  /**
   * 宿主摆的十字线（同组别的图的光标）：按时间记，补历史、换数据后重新对到柱上。跟光标的十字线不同时存在：
   * 摆上去顶掉光标的，光标一动（moveCrosshair）又摘掉摆的；只有指针输入会摘，滚动、缩放、数据更新不会。
   */
  let external: ExternalCrosshair | null = null
  let hoverSeparator = -1
  let frameRequest = 0
  let dirtyMain = true
  let pendingResize: DeviceSize | undefined | null = null
  let lastTickAt = -Infinity
  let lastRange = ''
  let lastPriceRange = ''
  /** 上一帧主图价格轴是不是自动缩放；第一帧之前是 null（宿主自己设的初始值，不算变化）。 */
  let lastAutoScale: boolean | null = null
  let lastCrosshair = ''
  let lastPanes = ''
  // 动效状态
  const fling = new Fling()
  let zoomTarget: number | null = null
  let scroll: Tween | null = null
  let wheelPanAt = -Infinity
  let candle: { from: Bar; to: Bar; start: number; duration: number } | null = null
  /** 这一帧画的 K 线：平时就是显示用的 K 线；1 秒周期实时补间时是一份拷贝，最后一根是插值。 */
  let shown: Bar[] = model.display
  let reveal: { before: number; start: number } | null = null
  let labelColor: { color: string; from: string | null; start: number } | null = null
  // 可画层：内置的（极值、最高最低、动量箭头、脉冲）先挂上，外部的经 attachPrimitive 往后加。
  let primitives: ChartPrimitive[] = builtinPrimitives()
  /** 能拖行排序的表格副图各挂一个可画层（primitives/table-rows.ts），按副图 id 认；值是摘掉它的函数。 */
  const tableRows = new Map<string, () => void>()
  let ghost: { canvas: HTMLCanvasElement; start: number } | null = null
  let snapScales = true
  let snapTicks = true
  /**
   * 网页字体载完后的下一帧：价格轴宽度按新字体量出来的改，不走下面 2px 的死区。死区是免得行情一跳、价格轴宽度跟着抖；
   * 但第一次量时字体还没到，用后备字体量出的宽度跟 Inter 差不到 2px 的话，没有这一步就会一直留着旧宽度，
   * 绘图区差 1~2px，画面成了「字体先到还是后到」的函数（#299）。
   */
  let remeasureAxis = false
  let lastFrameAt = 0
  const priceFaders = new Map<string, Fader<number>>()
  const timeFader = new Fader<{ time: number; label: string }>()
  const secondaryFader = new Fader<number>()
  const marks = new TimeMarks()
  const footprints = new FootprintCache(() => invalidate())
  const crosshairListeners = new Set<(event: CrosshairEvent) => void>()
  const rangeListeners = new Set<(event: VisibleRangeEvent) => void>()
  const priceRangeListeners = new Set<(range: PriceRange) => void>()
  const autoScaleListeners = new Set<(on: boolean) => void>()
  const paneListeners = new Set<(panes: readonly PaneInfo[]) => void>()
  const paneChangeListeners = new Set<(change: PaneChange) => void>()
  const clickListeners = new Set<(event: ChartMouseEvent) => void>()
  const dblClickListeners = new Set<(event: ChartMouseEvent) => void>()
  const middleClickListeners = new Set<(event: ChartMouseEvent) => void>()
  const studyInputListeners = new Set<(event: StudyInputsEvent) => void>()
  const studyClockListeners = new Set<() => void>()

  /** 按钮的文字：每次现取，宿主换了 labels 回调后 relabel 时就是新的。 */
  const text = (id: ChartLabelId) => chartLabel(model.options.localization.labels, id)

  const surface = createSurface(
    container,
    (device) => {
      // 布局后、合成前绘制新尺寸，避免先把上一帧的图拉伸。限帧时 tick 保留最新尺寸。
      pendingResize = device
      dirtyMain = true
      if (frameRequest) cancelAnimationFrame(frameRequest)
      tick(performance.now())
    },
    () => {
      footprints.clear()
      remeasureAxis = true
      invalidate()
    },
  )
  const latest = createLatestButton(surface.root, text, scrollToLatest, () => setCrosshair(null))
  /** 指针在图上的位置（相对图表左上角，CSS 像素），不在图上是 null：按钮的「悬停」显示方式据此。 */
  let pointer: { x: number; y: number } | null = null
  const nav = createNavButtons(surface.root, text, {
    zoom: (factor) => zoomTo(zoomBase() * factor),
    scroll: (direction) => scrollBy((direction * NAV_SCROLL * layout.paneWidth) / time.barSpacing),
    reset: resetView,
    invalidate,
    enter: () => setCrosshair(null),
  })
  const engagement = trackEngagement(surface.root, () => syncButtons())
  const paneButtons = createPaneButtons(surface.root, text, {
    move: movePane,
    collapse: (id) => changeLayout(toggleCollapsed(model.paneLayout(), id)),
    maximize: (id) => changeLayout(toggleMaximized(model.paneLayout(), id)),
    enter: () => setCrosshair(null),
  })
  /** 上次按钮据以显示的指针状态（在不在图上、在哪一格上）：没变就不重摆，指针一动一堆事件不要每次都碰 DOM。 */
  let pointed = ''
  const track = (event: PointerEvent | null) => {
    if (event) {
      const rect = surface.root.getBoundingClientRect()
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    } else pointer = null
    const key = pointer ? (model.panes[paneAt(model.boxes(), pointer.y)]?.id ?? '-') : ''
    if (key === pointed) return
    pointed = key
    syncButtons()
  }
  surface.root.addEventListener('pointerenter', track)
  surface.root.addEventListener('pointermove', track)
  surface.root.addEventListener('pointerleave', () => track(null))
  const interaction = attachInteraction({
    model,
    layout,
    overlay: surface.overlay,
    primitives: () => primitives,
    paneCursor: () => paneCursor(model.options.crosshair.mode, model.options.colors),
    moveCrosshair,
    leave() {
      setCrosshair(null)
      setHoverSeparator(-1)
    },
    setHoverSeparator,
    invalidate: () => invalidate(),
    stopMotion,
    zoomTo,
    zoomBase,
    cancelZoom() {
      zoomTarget = null
    },
    animateReset,
    fling: (velocity) => fling.start(velocity),
    wheelPanned() {
      wheelPanAt = performance.now()
    },
    click(event) {
      for (const listener of clickListeners) listener(event)
    },
    dblClick(event) {
      for (const listener of dblClickListeners) listener(event)
    },
    middleClick(event) {
      for (const listener of middleClickListeners) listener(event)
    },
  })
  interaction.refreshCursor()

  /** 当前要缩放到的间距（缩放动画中是目标值）。 */
  function zoomBase() {
    return zoomTarget ?? time.barSpacing
  }

  /** 挂可画层：挂上就重画；返回的函数摘掉它（摘过再调不做事）。 */
  function attachPrimitive(primitive: ChartPrimitive) {
    primitives = [...primitives, primitive]
    primitive.attached?.({ requestUpdate: () => invalidate() })
    invalidate()
    return () => {
      if (!primitives.includes(primitive)) return
      primitives = primitives.filter((item) => item !== primitive)
      primitive.detached?.()
      invalidate()
    }
  }

  /** 画成表格的副图各挂一个拖行排序的可画层，副图没了就摘掉；松手时把新的先后作为参数发给宿主。 */
  function syncTableRows() {
    const wanted = new Set(model.panes.filter((pane) => pane.study?.def.table).map((pane) => pane.id))
    for (const [id, detach] of tableRows)
      if (!wanted.has(id)) {
        detach()
        tableRows.delete(id)
      }
    for (const id of wanted) {
      if (tableRows.has(id)) continue
      const table = () => {
        const study = model.paneById(id)?.study
        if (!study || study.spec.visible === false) return null
        return study.output ? (study.output.table ?? null) : undefined
      }
      tableRows.set(
        id,
        attachPrimitive(
          tableRowsPrimitive(id, table, (keys) => {
            const key = table()?.order
            if (key) for (const listener of studyInputListeners) listener({ id, inputs: { [key]: keys.join(',') } })
          }),
        ),
      )
    }
  }

  function paneViews(): PaneView[] {
    return model.panes.map((pane) => ({
      id: pane.id,
      top: pane.box.top,
      height: pane.box.height,
      price: pane.price,
      format: model.paneFormat(pane),
      main: pane === model.mainPane,
      collapsed: pane.collapsed,
      // 主图这一格：叠加的指标、不占副图的指标（#1123），以及副图指标里强制叠到主图的部分（force_overlay）。
      studies: (() => {
        if (pane.study) {
          const output = paneStudyOutput(pane.study.output ?? emptyOutput())
          return [
            {
              id: pane.study.spec.id,
              name: pane.study.def.short,
              output: localizeOutput(model.options.localization.labels, output),
              visible: pane.study.spec.visible !== false,
            },
          ]
        }
        if (pane.series) return []
        const list: PaneView['studies'][number][] = model.studies
          .filter((state) => !model.studyOwnsPane(state))
          .map((state) => ({
            id: state.spec.id,
            name: state.def.short,
            output: localizeOutput(model.options.localization.labels, state.output ?? emptyOutput()),
            visible: state.spec.visible !== false,
          }))
        for (const state of model.studies) {
          if (!model.studyOwnsPane(state) || !state.output) continue
          const forced = forcedStudyOutput(state.output)
          if (!forced) continue
          list.push({
            id: state.spec.id,
            name: state.def.short,
            output: localizeOutput(model.options.localization.labels, forced),
            visible: state.spec.visible !== false,
          })
        }
        return list
      })(),
    }))
  }

  /** 加上的序列这一帧怎么画（点与最新值在 model.fit 里算好了）。蜡烛、美国线的标签按最后一根的涨跌上色，线、面积用序列的颜色。 */
  function seriesViews(): SeriesView[] {
    const colors = model.options.colors
    return model.added
      .filter((series) => series.options.visible)
      .map((series) => {
        const up = series.options.up ?? colors.up
        const down = series.options.down ?? colors.down
        const label = model.seriesLabel(series)
        const last = series.last()
        const background =
          series.type === 'line' || series.type === 'area' || !last
            ? series.options.color
            : last.close >= last.open
              ? up
              : down
        return {
          id: series.id,
          pane: seriesPaneId(series.options),
          type: series.type,
          price: model.scaleOf(series),
          color: series.options.color,
          up,
          down,
          points: series.points,
          label: label && { ...label, background },
        }
      })
  }

  function secondaryAxis(): Frame['secondaryAxis'] {
    const price = model.secondaryScale()
    return price ? { price, format: model.secondaryFormat() } : undefined
  }

  /** 这一帧的刻度，带淡入淡出。百分比、以 100 为基准的坐标的刻度随基准变，不做淡入淡出。 */
  function fadedTicks(base: Frame, now: number): Frame['ticks'] {
    const raw = tickCandidates(base)
    const instant = snapTicks
    snapTicks = false
    for (const id of priceFaders.keys()) if (!model.panes.some((pane) => pane.id === id)) priceFaders.delete(id)
    secondaryFader.sync(
      raw.secondary.map((value) => [String(value), value] as const),
      now,
      instant,
    )
    const secondaryTicks = secondaryFader.entries(now).map((entry) => ({ price: entry.value, alpha: entry.alpha }))
    const priceTicks = model.panes.map((pane, index) => {
      let fader = priceFaders.get(pane.id)
      if (!fader) {
        fader = new Fader<number>()
        priceFaders.set(pane.id, fader)
      }
      fader.sync(
        raw.price[index].map((value) => [String(value), value] as const),
        now,
        instant || pane.price.relative,
      )
      return fader.entries(now).map((entry) => ({ price: entry.value, alpha: entry.alpha }))
    })
    timeFader.sync(
      raw.time.map((tick) => [String(tick.time), { time: tick.time, label: tick.label }] as const),
      now,
      instant,
    )
    const timeTicks = timeFader.entries(now).flatMap((entry) => {
      const index = indexOfTime(shown, entry.value.time)
      return index < 0 ? [] : [{ index, label: entry.value.label, alpha: entry.alpha }]
    })
    return { price: priceTicks, time: timeTicks, secondary: secondaryTicks }
  }

  const ticksMoving = (now: number) =>
    timeFader.active(now) || secondaryFader.active(now) || [...priceFaders.values()].some((fader) => fader.active(now))

  /** 宿主给的「现在」（回放时刻）；null 是墙上时间。 */
  let nowSource: (() => number) | null = null

  function frame(now = performance.now(), withTicks = false): Frame {
    const base: Frame = {
      bars: shown,
      time,
      price: model.price,
      options: model.options,
      precision: model.precision,
      layout,
      now: nowSource ? nowSource() : Date.now(),
      clock: now,
      panes: paneViews(),
      series: seriesViews(),
      marks,
      footprints,
      primitives,
      secondaryAxis: secondaryAxis(),
      last: model.last(),
      reveal: reveal
        ? { before: reveal.before, alpha: 1 - Math.min(1, (now - reveal.start) / MOTION.prependRevealMs) }
        : undefined,
      labelFade: labelColor?.from
        ? { from: labelColor.from, progress: Math.min(1, (now - labelColor.start) / MOTION.labelCrossfadeMs) }
        : undefined,
      covers: covers(),
    }
    return withTicks ? { ...base, ticks: fadedTicks(base, now) } : base
  }

  /** 显示用的 K 线换了：这一帧画的跟上（补间中留一份拷贝给插值用）。 */
  function syncShown() {
    shown = candle ? [...model.display] : model.display
  }

  /** 实时 K 线补间照 OpenMarket：只有 1 秒周期在同一根被更新时，开高低收 200ms 线性滑过去；其他周期直接到位。 */
  function tweenLastBar(previous: Bar | undefined, now: number) {
    const target = model.last()
    if (model.options.intervalMs !== 1000 || !previous || !target || previous.time !== target.time) {
      candle = null
      shown = model.display
      return
    }
    candle = { from: previous, to: target, start: now, duration: MOTION.liveCandle1sMs }
    shown = [...model.display]
    shown[shown.length - 1] = previous
  }

  function stepCandle(now: number): boolean {
    if (!candle) return false
    const p = Math.min(1, (now - candle.start) / candle.duration)
    shown[shown.length - 1] = lerpBar(candle.from, candle.to, p)
    if (p >= 1) {
      candle = null
      shown = model.display
      return false
    }
    return true
  }

  function stopMotion() {
    fling.stop()
    scroll = null
  }

  /** 现价标签第二行（宿主给的）量宽用的样子：数字都换成 0，只增不减（还差 114 笔 → 99 笔时轴不跟着缩一下），没有第二行时清掉。 */
  let noteSample: string | null = null

  function measureAxis() {
    const last = model.last()
    if (!last) return MIN_AXIS_WIDTH
    const ctx = surface.mainCtx
    ctx.font = pillFont(model.options.font, layout.dpr)
    const samples = ['00:00:00', model.price.format(last.close, model.precision)]
    for (const pane of model.panes) {
      const format = model.paneFormat(pane)
      samples.push(format(pane.price.priceAt(0)), format(pane.price.priceAt(pane.box.height)))
    }
    for (const series of model.added) {
      const label = model.seriesLabel(series)
      if (label?.axis === 'primary') samples.push(label.text)
    }
    // 指标只开名称（没开值）时，名字写在轴上的一块标签里：轴也要放得下。
    const studyLabels = model.options.studyLabels
    if (studyLabels.name && !studyLabels.value)
      for (const pane of paneViews())
        for (const study of pane.studies)
          if (study.visible)
            for (const plot of study.output.plots)
              if (plot.values[plot.values.length - 1] != null) samples.push(studyLabelName(study, plot))
    const { countdown, note, name, label, format } = model.options.lastPrice
    // 「价格和百分比值」的百分比行也要放得下。
    if (format === 'priceAndPercent' && hasLabel(label)) samples.push(model.price.percentFromBase(last.close))
    // 现价标签关着、只画名字的那一块（见 price-labels.ts 的 lastNameLabel）：轴也要放得下名字。
    if (name && !hasLabel(label)) samples.push(name)
    if (countdown && note) {
      const sample = note.replace(/\d/g, '0')
      if (noteSample === null || ctx.measureText(sample).width > ctx.measureText(noteSample).width) noteSample = sample
      samples.push(noteSample)
    } else noteSample = null
    const widest = Math.max(...samples.map((text) => ctx.measureText(text).width)) / layout.dpr
    return Math.max(MIN_AXIS_WIDTH, axisWidthFor(widest))
  }

  /** 副价格轴要多宽：跟主价格轴一样按最宽的胶囊文字量（副轴的上下沿、副轴上序列的最新值），最少 56px；没有副轴是 0。 */
  function measureSecondary() {
    const secondary = model.secondaryScale()
    if (!secondary) return 0
    const ctx = surface.mainCtx
    ctx.font = pillFont(model.options.font, layout.dpr)
    const format = model.secondaryFormat()
    const samples = [format(secondary.priceAt(0)), format(secondary.priceAt(secondary.height))]
    for (const series of model.added) {
      const label = model.seriesLabel(series)
      if (label?.axis === 'secondary') samples.push(label.text)
    }
    const widest = Math.max(...samples.map((text) => ctx.measureText(text).width)) / layout.dpr
    return Math.max(MIN_AXIS_WIDTH, axisWidthFor(widest))
  }

  /** 左右两列价格轴各多宽：主价格轴在 `priceScale.side` 那一列，副价格轴在另一列；没有的那一列是 0（主价格轴放左边又没有副轴时右边没有轴）。 */
  function measureColumns() {
    const primary = measureAxis()
    const secondary = measureSecondary()
    return model.mainSide() === 'right' ? { right: primary, left: secondary } : { right: secondary, left: primary }
  }

  function relayout(device?: DeviceSize) {
    const size = surface.measure(device)
    layout.dpr = size.dpr
    layout.width = size.width
    layout.height = size.height
    applyAxisWidth(layout.axisWidth, layout.leftWidth)
  }

  function applyAxisWidth(width: number, left: number) {
    layout.axisWidth = width
    layout.leftWidth = left
    layout.paneWidth = Math.max(0, layout.width - width - left)
    layout.paneHeight = Math.max(0, layout.height - AXIS_HEIGHT)
    time.setWidth(layout.paneWidth)
    model.layoutPanes(layout.paneHeight)
  }

  /** 可画层要求包进自动缩放的价格范围。 */
  function primitiveExtent(pane: string, from: number, to: number, range: Extent) {
    for (const primitive of primitives) {
      if ((primitive.pane ?? 'main') !== pane) continue
      const margins = primitive.autoscaleMargins?.(shown, from, to)
      if (margins) {
        range.margins = {
          above: Math.max(range.margins?.above ?? 0, Number.isFinite(margins.above) ? margins.above : 0),
          below: Math.max(range.margins?.below ?? 0, Number.isFinite(margins.below) ? margins.below : 0),
        }
      }
      const extent = primitive.autoscale?.(from, to)
      if (!extent) continue
      range.low = Math.min(range.low, extent.low)
      range.high = Math.max(range.high, extent.high)
    }
    if (!range.margins || model.options.buttons.navigation === 'hidden') return
    // 只给与按钮相交的窗格留空间。用户移入图表时再计算会让正要点的标记跳走。
    const target = model.panes.find((item) => item.id === pane)
    if (!target) return
    const { box, price } = target
    const overlap = Math.max(0, box.top + box.height - (layout.paneHeight - NAV_INSET))
    const bottom = price.inverted ? 'above' : 'below'
    if (range.margins[bottom] > 0) range.margins[bottom] += overlap
  }

  /** 一帧：先推进各个动画，再画。还有东西在动就预约下一帧。 */
  function render(now = performance.now()) {
    frameRequest = 0
    // undefined 表示浏览器只提供 CSS 尺寸；null 才是没有待处理的变化。
    if (pendingResize !== null) {
      relayout(pendingResize)
      pendingResize = null
    }
    if (layout.width === 0 || layout.height === 0) return
    const dt = lastFrameAt ? frameDt(now - lastFrameAt) : 1 / 60
    const held = nav.held()
    let moving = held !== null
    if (held) {
      // 每段原有滚动动画走一个点击步长；直接推进视口，松手不留待播的目标。
      fling.stop()
      scroll = null
      zoomTarget = null
      const steps = (dt * 1000) / MOTION.scrollTweenMs
      if (held === 'nav.zoomIn' || held === 'nav.zoomOut') {
        time.setSpacing(time.barSpacing * NAV_ZOOM ** (held === 'nav.zoomIn' ? steps : -steps))
      } else {
        const bars = (steps * NAV_SCROLL * layout.paneWidth) / time.barSpacing
        time.setRightOffset(time.rightOffset + (held === 'nav.scrollLeft' ? -bars : bars))
      }
      dirtyMain = true
    }
    if (fling.active) {
      const before = time.rightOffset
      time.pan(fling.step(dt))
      if (time.rightOffset === before) fling.stop()
      dirtyMain = true
      moving ||= fling.active
    }
    if (zoomTarget !== null) {
      const current = Math.log(time.barSpacing)
      const target = Math.log(zoomTarget)
      if (Math.abs(target - current) < 1e-3) {
        time.setSpacing(zoomTarget)
        zoomTarget = null
      } else time.setSpacing(Math.exp(approach(current, target, MOTION.zoomEaseRate, dt)))
      dirtyMain = true
      moving ||= zoomTarget !== null
    }
    if (scroll) {
      time.setRightOffset(scroll.value(now))
      if (scroll.done(now)) scroll = null
      dirtyMain = true
      moving ||= scroll !== null
    }
    if (candle) {
      moving ||= stepCandle(now)
      dirtyMain = true
    }
    if (reveal) {
      if (now - reveal.start >= MOTION.prependRevealMs) reveal = null
      else moving = true
      dirtyMain = true
    }
    if (labelColor?.from) {
      if (now - labelColor.start >= MOTION.labelCrossfadeMs) labelColor.from = null
      else moving = true
      dirtyMain = true
    }
    // 手势中价格轴走包络（照 OpenMarket），不跟着每根进出的 K 线抖；触控板横滑停下后再保持一会儿。
    const wheelHold = now - wheelPanAt < WHEEL_PAN_HOLD_MS
    const gesture =
      !!held || interaction.panning() || fling.active || zoomTarget !== null || scroll !== null || wheelHold
    for (const scale of model.priceScales()) scale.hold(gesture)
    if (wheelHold) {
      moving = true
      dirtyMain = true
    }
    if (dirtyMain) {
      model.ensureStudies()
      const how = snapScales ? 'snap' : 'ease'
      snapScales = false
      model.fit(shown, how, layout.paneWidth, primitiveExtent)
      const columns = measureColumns()
      const exact = remeasureAxis
      remeasureAxis = false
      const gap = exact ? 0 : 2
      if (Math.abs(columns.right - layout.axisWidth) > gap || Math.abs(columns.left - layout.leftWidth) > gap) {
        applyAxisWidth(columns.right, columns.left)
        model.fit(shown, how, layout.paneWidth, primitiveExtent)
      }
      for (const scale of model.priceScales()) if (scale.ease(dt)) moving = true
      drawMain(surface.mainCtx, frame(now, true))
      if (ticksMoving(now)) moving = true
      dirtyMain = false
      emitRange()
      emitPriceRange()
      emitAutoScale()
      emitPanes()
      syncButtons()
      refreshCrosshair()
      latest.sync(
        model.display.length > 0 && time.visibleRange().to < model.display.length - 1,
        layout.axisWidth,
        AXIS_HEIGHT,
      )
    }
    const ghostAlpha = ghost ? 1 - (now - ghost.start) / MOTION.crossfadeMs : 0
    if (ghost && ghostAlpha <= 0) ghost = null
    drawOverlay(surface.overlayCtx, frame(now), shownCrosshair().crosshair, {
      separator: hoverSeparator,
      ghost: ghost ? { image: ghost.canvas, alpha: ghostAlpha } : null,
    })
    // 可画层还在动：顶层的只续上层画布，其余的续主层。
    let animatingTop = false
    let animatingMain = false
    for (const primitive of primitives) {
      if (!primitive.animating?.(now)) continue
      if ((primitive.layer ?? 'normal') === 'top') animatingTop = true
      else animatingMain = true
    }
    lastFrameAt = moving || ghost || animatingTop || animatingMain ? now : 0
    if (moving || animatingMain) invalidate(true)
    else if (ghost || animatingTop) invalidate(false)
  }

  function scrollToLatest() {
    fling.stop()
    scroll = new Tween(time.rightOffset, time.defaultRightOffset, performance.now(), MOTION.scrollTweenMs)
    invalidate()
  }

  /** 导航按钮的向左 / 右滚：补间滚过去，连点接着上一次的目标往下滚（正数看更新的，负数看更早的；滚到头就停在头）。 */
  function scrollBy(bars: number) {
    fling.stop()
    const now = performance.now()
    const target = time.clampOffset((scroll ? scroll.to : time.rightOffset) + bars)
    scroll = new Tween(scroll ? scroll.value(now) : time.rightOffset, target, now, MOTION.scrollTweenMs)
    invalidate()
  }

  function scrollPage(direction: -1 | 1) {
    scrollBy(direction * Math.max(1, layout.paneWidth / time.barSpacing - 1))
  }

  function resetView() {
    animateReset()
    model.resetPanes()
    invalidate()
  }

  function resetTimeScale() {
    animateReset()
    invalidate()
  }

  /** 引擎自己的按钮此刻盖在图上的矩形（导航按钮组、回到最新）：上层画布的悬停牌躲开它们（Frame.covers）。 */
  function covers() {
    const list = [nav.cover(layout.height), latest.cover(layout.width, layout.height)]
    return list.filter((rect) => rect !== null)
  }

  /** 按钮的显示与摆放：显示方式、指针在不在图上 / 在哪一格上、窗格的位置都可能让它变，所以这几处变了都调。 */
  function syncButtons() {
    const { navigation, pane } = model.options.buttons
    nav.sync({
      mode: navigation,
      hover: pointer !== null || engagement.active(),
      data: model.display.length > 0,
      center: layout.leftWidth + layout.paneWidth / 2,
      bottom: AXIS_HEIGHT + NAV_GAP,
    })
    const hovered = pointer ? paneAt(model.boxes(), pointer.y) : -1
    paneButtons.sync({
      mode: pane,
      panes: model.paneInfo(layout.leftWidth, layout.axisWidth),
      hover: model.panes[hovered]?.id ?? null,
      axisWidth: layout.axisWidth,
    })
  }

  function emitPaneChange(change: PaneChange) {
    for (const listener of paneChangeListeners) listener(change)
  }

  /** 点折叠 / 最大化按钮：图先改，再告诉宿主存下来。 */
  function changeLayout(next: PaneLayout) {
    model.setPaneLayout(next)
    invalidate()
    emitPaneChange({ type: 'layout', layout: model.paneLayout() })
  }

  function movePane(id: string, delta: -1 | 1) {
    const over = model.movePane(id, delta)
    if (over === null) return
    invalidate()
    emitPaneChange({ type: 'move', id, over })
  }

  function invalidate(mainLayer = true) {
    if (mainLayer) dirtyMain = true
    if (!frameRequest) frameRequest = requestAnimationFrame(tick)
  }

  /** 帧率上限（options.maxFps，0 不限）：离上一帧太近就让过这一次，留半毫秒给帧时间的抖动。 */
  function tick(now: number) {
    const cap = model.options.maxFps
    if (cap > 0 && now - lastTickAt < 1000 / cap - 0.5) {
      frameRequest = requestAnimationFrame(tick)
      return
    }
    lastTickAt = now
    render(now)
  }

  /** 换图型 / 坐标模式时：把旧画面留在上层淡出（交叉淡化）。 */
  function crossfade() {
    if (layout.width === 0 || shown.length === 0) return
    const canvas = ghost?.canvas ?? document.createElement('canvas')
    canvas.width = Math.round(layout.width * layout.dpr)
    canvas.height = Math.round(layout.height * layout.dpr)
    canvas.getContext('2d')!.drawImage(surface.main, 0, 0)
    ghost = { canvas, start: performance.now() }
  }

  function emitRange() {
    const { from, to } = time.visibleRange()
    // 边缘挪了不到一根也算变了：拖动、缩放时每帧发一次，宿主（组内同步时间）才能跟到停下的那一刻。
    const edges = time.logicalRange()
    const key = `${from}:${to}:${model.display.length}:${edges.from.toFixed(3)}:${edges.to.toFixed(3)}`
    if (key === lastRange) return
    lastRange = key
    for (const listener of rangeListeners) listener({ from, to, count: model.display.length })
  }

  function currentPriceRange(): PriceRange | null {
    const main = model.panes[0]
    return main?.price.isFitted ? main.price.priceRange() : null
  }

  function priceRangeKey(range: PriceRange | null): string {
    return range ? `${range.low.toPrecision(9)}:${range.high.toPrecision(9)}` : ''
  }

  function emitPriceRange() {
    const range = currentPriceRange()
    const key = priceRangeKey(range)
    if (key === lastPriceRange) return
    lastPriceRange = key
    if (range) for (const listener of priceRangeListeners) listener(range)
  }

  /** 主图价格轴自动缩放开关变了（拖价格轴、竖直拖图转手动，双击价格轴、重置回自动，宿主调选项也算）就发一次；每帧只比一次。 */
  function emitAutoScale() {
    const on = model.price.autoScale
    const before = lastAutoScale
    lastAutoScale = on
    if (before !== null && before !== on) for (const listener of autoScaleListeners) listener(on)
  }

  function setVisiblePriceRange(range: PriceRange) {
    const main = model.panes[0]
    if (!main) return
    main.price.setPriceRange(range.low, range.high)
    // 摆好之后的样子：它引起的变化是回声，不发回去。
    lastPriceRange = priceRangeKey(currentPriceRange())
    invalidate()
  }

  function emitPanes() {
    const info = model.paneInfo(layout.leftWidth, layout.axisWidth)
    const key = JSON.stringify(info)
    if (key === lastPanes) return
    lastPanes = key
    for (const listener of paneListeners) listener(info)
  }

  /**
   * 光标的十字线吸附（options.crosshair.snap）：画着十字线、指针在主图里时，横线挪到这根柱离指针最近的开高低收上，
   * 画的和事件里报的价都是吸附后的（同组别的图拿它画横线）；指针在副图、宿主摆的、没吸上，原样。
   * 存的 y 仍是指针的：价格轴动（自动缩放、实时 K 线变）时吸附的位置每帧跟着重算。
   */
  function snapped(at: Crosshair): Crosshair {
    const { mode, snap } = model.options.crosshair
    const main = model.panes[0]
    const bar = shown[at.index]
    if (mode !== 'normal' || snap === 'off' || at.y === null || !main || !bar) return at
    if (paneAt(model.boxes(), at.y) !== 0) return at
    const yOf = (value: number) => main.price.yOf(value)
    const price = snapPrice(bar, model.options.seriesType, at.y - main.box.top, yOf, snap)
    return price === null ? at : { index: at.index, y: main.box.top + yOf(price) }
  }

  /** 画哪条十字线：光标的，或宿主摆的（两条不同时存在；时间对不上现有的柱就没有，价格不在主图里就只有竖线）。 */
  function shownCrosshair(): { crosshair: Crosshair | null; external: boolean } {
    if (crosshair) return { crosshair: snapped(crosshair), external: false }
    if (!external) return { crosshair: null, external: false }
    const index = indexOfTime(model.display, external.time)
    if (index < 0) return { crosshair: null, external: false }
    const main = model.panes[0]
    const y = main && external.price !== null ? main.box.top + main.price.yOf(external.price) : null
    const inMain = main && y !== null && y >= main.box.top && y < main.box.top + main.box.height
    return { crosshair: { index, y: inMain ? y : null }, external: true }
  }

  function crosshairEvent(): CrosshairEvent {
    const shown = shownCrosshair()
    const at = shown.crosshair
    const bar = at ? (model.raw[at.index] ?? null) : null
    const hovered = at && at.y !== null ? (model.panes[paneAt(model.boxes(), at.y)] ?? null) : null
    return at && bar
      ? {
          index: at.index,
          bar,
          pane: hovered?.id ?? null,
          price: hovered && at.y !== null ? hovered.price.priceAt(at.y - hovered.box.top) : null,
          x: time.xOf(at.index),
          y: at.y,
          external: shown.external,
        }
      : { index: null, bar: null, pane: null, price: null, x: null, y: null, external: false }
  }

  function emitCrosshair() {
    const event = crosshairEvent()
    lastCrosshair = `${event.index}:${event.pane}:${event.price}`
    for (const listener of crosshairListeners) listener(event)
  }

  /**
   * 光标没动、光标那一格的价格变了（惯性滑动、价格轴自动缩放）：光标停在像素上，价格跟着轴变，这一帧要再发一次，
   * 宿主才能让同组别的图的价格横线跟上这张图上读到的价格。宿主摆的十字线是按价格画的，不用再发。
   */
  function refreshCrosshair() {
    if (!crosshair) return
    const event = crosshairEvent()
    if (`${event.index}:${event.pane}:${event.price}` !== lastCrosshair) emitCrosshair()
  }

  function setExternalCrosshair(next: ExternalCrosshair | null) {
    if (next?.time === external?.time && next?.price === external?.price) return
    external = next
    // 摆上去就是现在的十字线：光标这时在图上也让位，光标再动才拿回去。
    if (next) crosshair = null
    emitCrosshair()
    invalidate(false)
  }

  /** 指针输入（移动、拖、滚轮）到了这张图上：宿主摆的十字线摘掉，不留着等光标走了再露出来。 */
  function moveCrosshair(x: number, y: number) {
    const released = external !== null
    external = null
    if (model.display.length === 0 || x >= layout.paneWidth || y >= layout.paneHeight || x < 0 || y < 0) {
      setCrosshair(null, released)
      return
    }
    const index = Math.min(model.display.length - 1, Math.max(0, Math.round(time.indexAt(x))))
    setCrosshair({ index, y })
  }

  /** changed：光标的十字线没变，但画面上的十字线变了（摘掉了宿主摆的），也要发事件、重画。 */
  function setCrosshair(next: Crosshair | null, changed = false) {
    if (next === null && crosshair === null && !changed) return
    crosshair = next
    emitCrosshair()
    invalidate(false)
  }

  function setHoverSeparator(index: number) {
    if (index === hoverSeparator) return
    hoverSeparator = index
    invalidate(false)
  }

  function zoomTo(spacing: number) {
    fling.stop()
    zoomTarget = time.clampSpacing(spacing)
    invalidate()
  }

  function animateReset() {
    zoomTo(time.defaultSpacing)
    scroll = new Tween(time.rightOffset, time.defaultRightOffset, performance.now(), MOTION.scrollTweenMs)
  }

  latest.paint(model.options.colors)
  nav.paint(model.options.colors)
  paneButtons.paint(model.options.colors)
  // 分钟指标（量比的盘中折算）自己按整分重算并通知宿主，不靠倒计时、新行情或操作（study-clock.ts）。
  const studyClock = createStudyClock({
    now: () => model.now(),
    active: () => model.studies.some((state) => state.def.clock === 'minute'),
    tick: () => {
      model.ensureStudies()
      invalidate()
      for (const listener of studyClockListeners) listener()
    },
  })
  const ticker = window.setInterval(() => {
    if (model.options.lastPrice.countdown && model.options.intervalMs !== null && model.display.length > 0) invalidate()
    // 十字线时间标签下的「离现在多久」跟着 frame.now 走：十字线停着不动时也要每秒重画上层，不依赖倒计时开没开
    else if (shownCrosshair().crosshair) invalidate(false)
  }, 1000)
  relayout()

  const subscribe = <T>(set: Set<T>, listener: T) => {
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  return {
    element: surface.root,
    invalidate,
    stopMotion,
    cancelZoom() {
      zoomTarget = null
    },
    zoomTo,
    zoomBase,
    animateReset,
    resetView,
    resetTimeScale,
    scrollToLatest,
    scrollPage,
    shownLast: () => shown[shown.length - 1],
    dataReset() {
      stopMotion()
      zoomTarget = null
      candle = null
      reveal = null
      labelColor = null
      snapScales = true
      snapTicks = true
      syncShown()
      crosshair = null
      emitCrosshair()
      invalidate()
    },
    dataPrepended(added) {
      syncShown()
      if (crosshair) crosshair = { ...crosshair, index: crosshair.index + added }
      // 宿主摆的按时间记，画面不用动；但事件里的序号后移了，要再发一次。
      else if (external) emitCrosshair()
      reveal = { before: added, start: performance.now() }
      invalidate()
    },
    dataUpdated(previous) {
      const now = performance.now()
      syncShown()
      // 右边的柱被拿掉了（pop）：光标停在那几根上时挪到现在的最后一根。
      if (crosshair && crosshair.index >= shown.length) crosshair = { ...crosshair, index: shown.length - 1 }
      tweenLastBar(previous, now)
      // 现价标签涨跌换色：旧底色 200ms 淡出（照 OpenMarket 的价格标签交叉淡化）。
      const color = lastPriceColor(model.options, model.display, model.last()!)
      if (labelColor && labelColor.color !== color) labelColor = { color, from: labelColor.color, start: now }
      else if (!labelColor) labelColor = { color, from: null, start: now }
      if (crosshair === null) emitCrosshair()
      invalidate()
    },
    optionsChanged(restyled, colors, labels) {
      if (restyled) {
        crossfade()
        snapTicks = true
      }
      if (colors) {
        latest.paint(model.options.colors)
        nav.paint(model.options.colors)
        paneButtons.paint(model.options.colors)
      }
      if (labels) {
        latest.relabel()
        nav.relabel()
        paneButtons.relabel()
      }
      syncButtons()
      interaction.refreshCursor()
      syncShown()
      invalidate()
    },
    studiesChanged() {
      syncTableRows()
      studyClock.sync()
      invalidate()
    },
    attachPrimitive,
    subscribeStudyInputs: (listener) => subscribe(studyInputListeners, listener),
    subscribeStudyClock: (listener) => subscribe(studyClockListeners, listener),
    subscribeCrosshair: (listener) => subscribe(crosshairListeners, listener),
    setCrosshair: setExternalCrosshair,
    subscribeVisibleRange: (listener) => subscribe(rangeListeners, listener),
    visiblePriceRange: currentPriceRange,
    setVisiblePriceRange,
    subscribeVisiblePriceRange: (listener) => subscribe(priceRangeListeners, listener),
    autoScale: () => model.price.autoScale,
    subscribeAutoScale: (listener) => subscribe(autoScaleListeners, listener),
    paneInfo: () => model.paneInfo(layout.leftWidth, layout.axisWidth),
    regionAt(x, y) {
      const where = interaction.region(x - layout.leftWidth, y)
      if (where === 'pane' || where === 'time' || where === 'separator' || where === 'corner')
        return { kind: where === 'pane' ? 'plot' : where }
      const side = x < layout.leftWidth ? 'left' : 'right'
      const pane = where === 'secondary' ? model.mainPane : model.panes[interaction.paneAt(y)]
      return { kind: 'price', side, pane: pane.id, secondary: where === 'secondary' }
    },
    hitAt: (x, y) => interaction.hitId(x - layout.leftWidth, y),
    hitInfo(id) {
      for (const primitive of primitives) {
        const info = primitive.describeHit?.(id)
        if (info) return info
      }
      return null
    },
    subscribePanes: (listener) => subscribe(paneListeners, listener),
    paneLayout: () => model.paneLayout(),
    setPaneLayout(layout) {
      model.setPaneLayout(layout)
      invalidate()
    },
    movePane,
    subscribePaneChanges: (listener) => subscribe(paneChangeListeners, listener),
    subscribeClick: (listener) => subscribe(clickListeners, listener),
    subscribeDblClick: (listener) => subscribe(dblClickListeners, listener),
    subscribeMiddleClick: (listener) => subscribe(middleClickListeners, listener),
    setNow(source) {
      nowSource = source
      model.now = source ?? (() => Date.now())
      studyClock.sync()
      invalidate()
    },
    screenshot() {
      render()
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(layout.width * layout.dpr)
      canvas.height = Math.round(layout.height * layout.dpr)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(surface.main, 0, 0)
      ctx.drawImage(surface.overlay, 0, 0)
      return canvas
    },
    remove() {
      interaction.dispose()
      engagement.dispose()
      nav.dispose()
      paneButtons.dispose()
      window.clearInterval(ticker)
      studyClock.dispose()
      if (frameRequest) cancelAnimationFrame(frameRequest)
      footprints.dispose()
      surface.dispose()
    },
  }
}
