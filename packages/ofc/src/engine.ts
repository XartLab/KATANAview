// OrderflowChartEngine —— 自研单 canvas 订单流图；密集足迹格 GPU-first，Canvas2D 负责兼容回退与文字/标注叠加层。
// 层序：订单簿热力背景 → 足迹格(bid|ask / delta 色) → K线描边 → POC/VWAP/现价线 → 大单气泡 → 轴 → 十字光标
// 时间轴 = footprint bar 索引对齐;热力列 = 每 bar 聚合的挂单簿均值(当前 bar 实时累积)。
// 框架无关:宿主喂数据(kd-feed lanes 一类)/主题/尺寸,引擎只管画。

import type { BigPrint, ClusterKind, ClusterScaling, DepthUpdate, EngineTheme, FootprintBar, NPocStatus, OrderBook, PrintInput, Wall } from './types'
import { groupFootprintLevels, type FootprintView } from './aggregate'
import { computeImbalanceDots, type ImbalanceDot, type ImbalanceMethod } from './imbalance'
import { buildVolumeProfile, type VolumeProfile } from './volume-profile'
import { computeCvd, type CvdPoint } from './cvd'
import { computeSignals, type Signal, type SignalOptions } from './signals'
import { FOOTPRINT_PALETTES, resolveOptions, type CellShape, type FootprintColors, type FootprintFontSize, type OfcOptions, type VolumeColoring, type VolumeUnit } from './options'
import { FpsEstimator, NOOP_TELEMETRY, readMemoryHint, type RendererDebugStats, type TelemetrySink } from './telemetry'
import { deriveTick, niceSteps } from './scale'
import { FootprintInstancedRenderer, type InstancedFootprintCell } from './footprint-instanced-renderer'
import { HeatmapRingBuffer, IntensityScaler, addLevel, intensityToAlpha, type HeatColumn } from './heatmap-ring-buffer'
import { VgpuHeatmapRenderer, type VgpuHeatLevel, type VgpuHeatmapPalette } from './vgpu-heatmap-renderer'
import { fmt, fmtCoin, fmtDelta, fmtNotional, fmtQty, fmtSigned, label, line, line2, pricePill, tooltip, withAlpha } from './paint'
import {
  clampPan,
  pixelDeltaToBars,
  pinchFactor,
  pointerDistance,
  pointerMidpoint,
  type PointerPos,
} from './touch'
import {
  hitTestDrawings,
  renderDrawingHandles,
  renderDrawingLayer,
  type DrawingMappers,
  type DrawingStyle,
  type DrawingTool,
  type OfcDrawing,
  type OfcDrawingAnchor,
} from './drawings'

// 热图网格常量（对齐 VgpuHeatmapRenderer 的固定 256 列 × 60 行）：引擎按可见 bar 排布，
// 列数 = 可见 bar 数（≤ HEATMAP_COLUMNS），行数固定 60 横跨可见价格范围。
const HEATMAP_COLUMNS = 256
const HEATMAP_ROWS = 60
/** ring buffer 容量：引擎按 bar 落列、容量封顶可证（无无界累积）。256 ≥ 任何可见窗口。 */
const HEAT_RING_CAPACITY = 256

/** 热力层渲染参数（draw() 局部闭包打包传入，避免重复计算 y/x 映射） */
type HeatLayerParams = {
  dpr: number
  t: EngineTheme
  vis: FootprintBar[]
  lo: number
  hi: number
  plotW: number
  plotH: number
  xAt: (i: number) => number
}

/** 子面板种类（RENDERING-SPEC §5） */
type PaneKind = 'delta' | 'cvd' | 'volume'
type OfcPane = { kind: PaneKind; dividerTop: number; top: number; height: number }
type OfcLayout = { w: number; h: number; plotW: number; mainH: number; panes: OfcPane[]; axisTop: number; axisW: number; axisH: number }
type PaneParams = {
  t: EngineTheme
  vis: FootprintBar[]
  startIdx: number
  plotW: number
  axisW: number
  w: number
  barW: number
  xAt: (i: number) => number
  hoverIdx: number
  cvd: CvdPoint[]
  signals: Array<{ s: Signal; i: number }>
  yMain: (price: number) => number
}
/** Footprint 字号（PRD v2 §5：XS 9 / S 10 / Default 11 / L 12.5 / XL 14） */
const FOOTPRINT_FONT_PX: Record<FootprintFontSize, number> = { xs: 9, s: 10, default: 11, l: 12.5, xl: 14 }

/** 子面板分隔手柄高度（RENDERING-SPEC §5：4px 可拖动） */
const PANE_DIVIDER_H = 4
/** 子面板最小高度（拖动下限） */
const PANE_MIN_H = 40
/** 子面板合计最多占（画布高 − 时间轴）的比例：主图永远是主角 */
const PANE_MAX_RATIO = 0.45

/** Naked POC 状态机单条结果：filledAt = 首个覆盖 POC 价格的后续 bar 时间（秒） */
type NPocEntry = { status: NPocStatus; filledAt?: number }


// issue #8：大单气泡阈值 / 每 bar 气泡上限从"模块级常量"改为"实例可覆盖参数"——
// 出厂默认仍取 OfcOptions（与迁移前行为完全一致），setOptions() 由宿主组件按
// 自己的设置合成传入覆盖值，未调用 setOptions() 时行为不变（见下方 private 字段初始值）。
export type EngineOptions = {
  /** 大单气泡触发阈值（手数），默认 OFC_DEFAULT_OPTIONS.bubbleMinSize */
  bubbleMinSize: number
  /** 每根 bar 最多画的气泡数，默认 OFC_DEFAULT_OPTIONS.bubblesPerBar */
  bubblesPerBar: number
  /** 足迹格每格合并的 tick 数（Phase 1.1 tick 聚合），默认 OFC_DEFAULT_OPTIONS.footprintPriceGrouping */
  footprintPriceGrouping: number
  /** 是否绘制失衡圆点（Phase 1.2），默认 OFC_DEFAULT_OPTIONS.showImbalance */
  showImbalance: boolean
  /** 失衡判定方法，默认 OFC_DEFAULT_OPTIONS.imbalanceMethod */
  imbalanceMethod: ImbalanceMethod
  /** 失衡阈值比例，默认 OFC_DEFAULT_OPTIONS.imbalanceRatio */
  imbalanceRatio: number
  /** 连续失衡叠加所需最小连续档数，默认 OFC_DEFAULT_OPTIONS.stackedImbalanceMinCount */
  stackedImbalanceMinCount: number
  /** 失衡圆点距最新 bar 的最大 bar 数窗口，默认 OFC_DEFAULT_OPTIONS.imbalanceMaxAge */
  imbalanceMaxAge: number
  /** 是否显示右侧 VRPOC 量分布侧栏，默认 OFC_DEFAULT_OPTIONS.showVolumeProfile */
  showVolumeProfile: boolean
  /** 量分布侧栏最大像素宽度，默认 OFC_DEFAULT_OPTIONS.volumeProfileWidth */
  volumeProfileWidth: number
  /** 热图开关，默认 OFC_DEFAULT_OPTIONS.showHeatmap */
  showHeatmap: boolean
  /** 热图色系（Phase 1.4），默认 OFC_DEFAULT_OPTIONS.heatmapColorScheme */
  heatmapColorScheme: 'rg' | 'by' | 'br' | 'mono'
  /** 热图强度归一化模式，默认 OFC_DEFAULT_OPTIONS.heatmapIntensityMode */
  heatmapIntensityMode: 'adaptive' | 'max'
  /** adaptive 模式分位数，默认 OFC_DEFAULT_OPTIONS.heatmapIntensityPercentile */
  heatmapIntensityPercentile: number
  /** 热图单元格 alpha 上下限，默认 OFC_DEFAULT_OPTIONS.heatmapAlphaMin/Max */
  heatmapAlphaMin: number
  heatmapAlphaMax: number
  /** 热图列衰减系数，默认 OFC_DEFAULT_OPTIONS.heatmapColumnDecay */
  heatmapColumnDecay: number
  /** 挂单墙渲染上限，默认 OFC_DEFAULT_OPTIONS.wallsMax */
  wallsMax: number
  /** 绘图工具默认线宽（Phase 4.1），默认 OFC_DEFAULT_OPTIONS.drawingLineWidth */
  drawingLineWidth: number
  /** 绘图工具默认标记尺寸（px，Phase 4.1），默认 OFC_DEFAULT_OPTIONS.drawingMarkerSize */
  drawingMarkerSize: number
  /** 绘图工具默认颜色（Phase 4.1）；undefined = 主题 accent，不影响既有渲染 */
  drawingColor?: string
  /** Footprint 聚类模式（T1），默认 OFC_DEFAULT_OPTIONS.clusterKind */
  clusterKind: ClusterKind
  /** Cluster 强度缩放策略（T1），默认 OFC_DEFAULT_OPTIONS.clusterScaling */
  clusterScaling: ClusterScaling
  /** Naked POC 高亮（T1），默认 OFC_DEFAULT_OPTIONS.showNakedPoc */
  showNakedPoc: boolean
  /** PRD v2 Footprint Settings → General */
  cellShape: CellShape
  footprintColors: FootprintColors
  colorIntensity: number
  fontSizeKey: FootprintFontSize
  volumeUnit: VolumeUnit
  volumeColoring: VolumeColoring
  /** bar 底 footer V/D（PRD v2 §7），默认开 */
  showFooter: boolean
  /** 子面板开关（RENDERING-SPEC §5），默认 OFC_DEFAULT_OPTIONS.showDeltaPane / showCvdPane / showVolumePane */
  showDeltaPane: boolean
  showCvdPane: boolean
  showVolumePane: boolean
  /** 6 种信号标记 + 信号面板（signal-markers.md），默认 OFC_DEFAULT_OPTIONS.showSignals */
  showSignals: boolean
  /** CVD 可靠段所需连续非零 bar 数（cvd-indicator.md §2.3），默认 OFC_DEFAULT_OPTIONS.cvdReliableMin */
  cvdReliableMin: number
  /** 信号阈值覆盖（signal-markers.md §2 默认阈值） */
  signalOptions: Partial<SignalOptions>
}

export class OrderflowChartEngine {
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private footprintGpu: FootprintInstancedRenderer | null = null
  private raf = 0
  private dirty = false
  private attached = false

  private opts: OfcOptions
  private telemetry: TelemetrySink

  private bars: FootprintBar[] = []
  // 订单簿热力存储：Phase 1.4 换成迁移来的 HeatmapRingBuffer（固定容量环形缓冲，列数封顶可证、
  // 热路径零分配稳态）。pushBookSample 按 bar 累积进当前列（heatCol），bar 推进时落一列；
  // setHeatmap/appendHeatmapColumn/pushDepth 也写进同一个 ring（见数据面注释）。
  private heatBuffer = new HeatmapRingBuffer(HEAT_RING_CAPACITY)
  private heatCol: HeatColumn | null = null // 当前累积列（最新 bar / 深度列）
  private heatTs = -1 // heatCol 对应的 barTime
  /** true = 当前列由 pushDepth 建立（连续更新同一列）；pushBookSample 会切回每 bar 模式 */
  private heatDepthMode = false
  /** true = 网格/深度模式（setHeatmap/appendHeatmapColumn/pushDepth）：渲染右对齐横跨绘图区；
   *  false = 每 bar 模式（pushBookSample）：渲染映射到可见 bar 下标 */
  private heatFixedGrid = false
  /** 网格模式的每列行数（行价格跨度=(priceMax-priceMin)/(rows-1)） */
  private heatGridRows = HEATMAP_ROWS
  private heatScaler = new IntensityScaler(HEAT_RING_CAPACITY)
  private heatDataVersion = 0 // 热图数据/窗口变更计数 → 驱动 VgpuHeatmapRenderer 上传
  private heatWindowKey = '' // 上次已上传的可见窗口形状（startIdx|visCount|barW|plotW）
  private heatGpu: VgpuHeatmapRenderer | null = null
  private heatGpuCanvas: HTMLCanvasElement | null = null
  /** 2D 回退光栅缓存：offscreen canvas，数据/几何/样式复合键门控重建，帧循环只 drawImage。 */
  private heatRasterCanvas: HTMLCanvasElement | null = null
  private heatRasterCtx: CanvasRenderingContext2D | null = null
  private heatRasterKey = ''
  private walls: Wall[] = [] // pushWalls 最近一组挂单墙
  private prints: BigPrint[] = []
  private last = 0
  private vwap = 0
  private tick = 0.01

  private barW: number
  private offset = 0 // 从最右回看的 bar 数（拖拽平移）
  private hover: { x: number; y: number } | null = null
  private dragX: number | null = null
  private dragOffset = 0

  // Phase 1.5 触控：pointer 会话跟踪 + 双指捏合状态机
  private pointers = new Map<number, PointerPos>()
  private dragPointerId: number | null = null
  private pinchActive = false
  private pinchStartDist = 0
  private pinchStartBarW = 0
  private pinchStartMidX = 0
  private pinchStartOffset = 0

  // issue #8：出厂默认取 OfcOptions（与迁移前模块常量同值），setOptions() 可实例覆盖
  private bubbleMinSize: number
  private bubblesPerBar: number
  private footprintPriceGrouping: number
  // Phase 1.1 聚合视图缓存：按 bar.time 键，键含 (grouping, tick)——二者任一变化即整体清空
  private groupingCache = new Map<number, FootprintView>()
  private groupingKey = ''

  // Phase 1.2 失衡圆点（实例可覆盖，出厂默认取 OfcOptions，与 bubbleMinSize 同款模式）
  private showImbalance: boolean
  private imbalanceMethod: ImbalanceMethod
  private imbalanceRatio: number
  private stackedImbalanceMinCount: number
  private imbalanceMaxAge: number

  // Phase 1.3 VRPOC 量分布侧栏；profile 在 setBars 时按全部已加载 bars 计算一次并缓存，
  // 平移/缩放不重分桶（"绝对价格网格"——见 volume-profile.ts 头部注释）
  private showVolumeProfile: boolean
  private volumeProfileWidth: number
  private vp: VolumeProfile | null = null

  // Phase 1.4 热图：色系/自适应强度/alpha/衰减/walls（实例可覆盖，出厂默认取 OfcOptions）
  private showHeatmap: boolean
  private heatmapColorScheme: 'rg' | 'by' | 'br' | 'mono'
  private heatmapIntensityMode: 'adaptive' | 'max'
  private heatmapIntensityPercentile: number
  private heatmapAlphaMin: number
  private heatmapAlphaMax: number
  private heatmapColumnDecay: number
  private wallsMax: number
  // T1 cluster 模式 / scaling / naked poc
  private clusterKind: ClusterKind
  // PRD v2 Footprint Settings → General
  private cellShape: CellShape
  private footprintColors: FootprintColors
  private colorIntensity: number
  private fontSizeKey: FootprintFontSize
  private volumeUnit: VolumeUnit
  private volumeColoring: VolumeColoring
  private showFooter: boolean
  private clusterScaling: ClusterScaling
  private showNakedPoc: boolean

  // Phase 4.1 绘图：drawings 数据 + draw-mode 状态机（点放锚点/拖手柄/Esc 取消）。
  // drawingStyle 与其余渲染选项同款「实例可覆盖」模式：setOptions/构造函数 option 覆盖，默认透明。
  private drawings: OfcDrawing[] = []
  private drawingStyle: DrawingStyle = {}
  private drawMode: DrawingTool | null = null
  private draft: OfcDrawing | null = null // 进行中的趋势线（首锚点已落、等第二击）
  private draftPreview: OfcDrawingAnchor | null = null // 悬停预览锚点（仅 trendline）
  private dragHandle: { drawingId: string; anchorIndex: number } | null = null
  private dragHandlePointerId: number | null = null
  private onDrawingsChange: ((drawings: OfcDrawing[]) => void) | null = null
  private onDrawModeChange: ((active: boolean) => void) | null = null
  /** 键盘 1-4 切换 clusterKind 时通知宿主（宿主据此持久化设置、同步工具栏高亮） */
  private onClusterKindChange: ((kind: ClusterKind) => void) | null = null
  /** Naked POC 状态缓存：按 bars 身份 + tick/聚合键失效（PRD §2.3 状态机对全部已加载 bars 判定） */
  private npocCache: { bars: FootprintBar[]; key: string; map: Map<number, NPocEntry> } | null = null
  // 子面板（RENDERING-SPEC §5）：开关 + 每块高度（拖分隔手柄可改，双击手柄复位）
  private showDeltaPane: boolean
  private showCvdPane: boolean
  private showVolumePane: boolean
  private paneHeights: Record<PaneKind, number>
  private dragDivider: PaneKind | null = null
  private dividerStartY = 0
  private dividerStartH = 0
  private lastLayout: OfcLayout | null = null
  /** 本帧生效的档位合并倍数（footprintPriceGrouping=0 时由格高自动推导） */
  private effGrouping = 1
  // 信号（signal-markers.md）+ CVD（cvd-indicator.md）缓存与信号面板点击热区
  private showSignals: boolean
  private signalOptions: Partial<SignalOptions>
  private cvdReliableMin: number
  private cvdCache: { bars: FootprintBar[]; key: string; data: CvdPoint[] } | null = null
  private signalCache: { bars: FootprintBar[]; key: string; data: { dots: ImbalanceDot[]; signals: Signal[] } } | null = null
  /** 点击信号面板后把十字光标钉在该 bar（指针再移动即解除） */
  private hoverLock: { barIdx: number; price: number } | null = null

  // 默认主题仅为"宿主尚未接线主题 CSS 变量前"的兜底占位——涨跌色恒由消费方
  // 从 --term-up/--term-down 读取后经 setTheme() 覆盖，这里的字面量绝不会是最终呈现色。
  private theme: EngineTheme = {
    up: '#26a69a',
    down: '#ef5350',
    text: '#9598a1',
    grid: '#2a2e39',
    bg: '#0b0e13',
    accent: '#e0b84c',
    // 足迹格色板 = PRD footprint-panel.md §3.1 / RENDERING-SPEC §2.1 的字面值（宿主可 setTheme 覆盖）
    fpBuy: '#26a69a',
    fpSell: '#ef5350',
    fpNeutral: '#666666',
    fpGrid: '#333333',
    poc: '#ffc107',
    nakedPoc: '#ff9800',
    zeroLine: '#444444',
    fpText: '#f2f2f2',
    paneBg: '#121212',
    paneBorder: '#333333',
    labelText: '#B8BEC8',
    cvdZero: '#555555',
    pocMarker: '#E4B33D',
    sigAbs: '#ef5350',
    sigImbBuy: '#26a69a',
    sigImbSell: '#ef5350',
    sigDivBear: '#f44336',
    sigDivBull: '#4caf50',
    sigExh: '#2196f3',
    sigUa: '#ffc107',
    sigHvn: '#7c4dff',
  }

  // Renderer Doctrine（issue #10 P0.5 §8）调试遥测：不进 canvas 绘制路径，纯计数/计时。
  private rendererId = `ofc-${Math.random().toString(36).slice(2, 9)}`
  private objectCount = 0
  private lastDrawMs = 0
  private cpuTimeMs = 0
  private gpuTimeMs: number | null = null
  private droppedFrames = 0
  private fpsEstimator = new FpsEstimator()

  private onFootprintGpuTime = (gpuTimeMs: number) => {
    this.gpuTimeMs = gpuTimeMs
    // Timer results are asynchronous (normally 1–2 submitted frames later). Push them
    // immediately so a non-dirty engine still exposes the latest real GPU duration.
    if (this.attached) {
      this.telemetry.report(this.rendererId, this.opts.telemetryLabel, this.getDebugStats(), this.fpsEstimator.fps())
    }
  }

  constructor(options?: Partial<OfcOptions>, telemetry: TelemetrySink = NOOP_TELEMETRY) {
    this.opts = resolveOptions(options)
    this.telemetry = telemetry
    this.barW = this.opts.barWidthDefault
    this.bubbleMinSize = this.opts.bubbleMinSize
    this.bubblesPerBar = this.opts.bubblesPerBar
    this.footprintPriceGrouping = this.opts.footprintPriceGrouping
    this.showImbalance = this.opts.showImbalance
    this.imbalanceMethod = this.opts.imbalanceMethod
    this.imbalanceRatio = this.opts.imbalanceRatio
    this.stackedImbalanceMinCount = this.opts.stackedImbalanceMinCount
    this.imbalanceMaxAge = this.opts.imbalanceMaxAge
    this.showVolumeProfile = this.opts.showVolumeProfile
    this.volumeProfileWidth = this.opts.volumeProfileWidth
    this.showHeatmap = this.opts.showHeatmap
    this.heatmapColorScheme = this.opts.heatmapColorScheme
    this.heatmapIntensityMode = this.opts.heatmapIntensityMode
    this.heatmapIntensityPercentile = this.opts.heatmapIntensityPercentile
    this.heatmapAlphaMin = this.opts.heatmapAlphaMin
    this.heatmapAlphaMax = this.opts.heatmapAlphaMax
    this.heatmapColumnDecay = this.opts.heatmapColumnDecay
    this.wallsMax = this.opts.wallsMax
    this.clusterKind = this.opts.clusterKind
    this.clusterScaling = this.opts.clusterScaling
    this.showNakedPoc = this.opts.showNakedPoc
    this.cellShape = this.opts.cellShape
    this.footprintColors = this.opts.footprintColors
    this.colorIntensity = this.opts.colorIntensity
    this.fontSizeKey = this.opts.fontSizeKey
    this.volumeUnit = this.opts.volumeUnit
    this.volumeColoring = this.opts.volumeColoring
    this.showFooter = this.opts.showFooter
    this.showDeltaPane = this.opts.showDeltaPane
    this.showCvdPane = this.opts.showCvdPane
    this.showVolumePane = this.opts.showVolumePane
    this.paneHeights = { delta: this.opts.deltaPaneHeight, cvd: this.opts.cvdPaneHeight, volume: this.opts.volumePaneHeight }
    this.showSignals = this.opts.showSignals
    this.cvdReliableMin = this.opts.cvdReliableMin
    this.signalOptions = {
      absVolumeRatio: this.opts.absVolumeRatio,
      absBodyRatio: this.opts.absBodyRatio,
      divLookback: this.opts.divLookback,
      exhWickBodyRatio: this.opts.exhWickBodyRatio,
      uaMinVolRatio: this.opts.uaMinVolRatio,
      hvnProximityTicks: this.opts.hvnProximityTicks,
      hvnMinBars: this.opts.hvnMinBars,
    }
    this.effGrouping = Math.max(1, this.opts.footprintPriceGrouping)
    this.drawingStyle = {
      ...(this.opts.drawingColor !== undefined ? { color: this.opts.drawingColor } : {}),
      lineWidth: this.opts.drawingLineWidth,
      markerSize: this.opts.drawingMarkerSize,
    }
  }

  attach(canvas: HTMLCanvasElement) {
    if (this.attached) this.detach()
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.attached = true
    this.gpuTimeMs = null
    const gpuRenderer = new FootprintInstancedRenderer(this.onFootprintGpuTime)
    this.footprintGpu = gpuRenderer
    void gpuRenderer.attach().then((enabled) => {
      if (this.footprintGpu !== gpuRenderer || !this.attached) {
        gpuRenderer.detach()
        return
      }
      if (enabled) this.invalidate()
    })
    // 热力 GPU surface 独立于足迹 GPU：各自 attach、各自回退，互不连坐。
    if (typeof document !== 'undefined' && typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const heatCanvas = document.createElement('canvas')
        heatCanvas.setAttribute('aria-hidden', 'true')
        heatCanvas.style.display = 'none'
        this.heatGpuCanvas = heatCanvas
        const heatRenderer = new VgpuHeatmapRenderer(this.telemetry)
        this.heatGpu = heatRenderer
        void heatRenderer.attach(heatCanvas).then((ready) => {
          if (this.heatGpu !== heatRenderer || !this.attached) {
            heatRenderer.detach()
            return
          }
          if (!ready) this.heatGpu = null
        }).catch(() => {
          if (this.heatGpu === heatRenderer) this.heatGpu = null
          heatRenderer.detach()
        })
      } catch {
        this.heatGpu = null
      }
    }
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('pointerup', this.onPointerUp)
    window.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('dblclick', this.onReset)
    // Phase 1.5：禁掉浏览器对画布的默认滚动手势，pointer 事件接管缩放/平移
    if (canvas.style) canvas.style.touchAction = 'none'
    // Phase 4.1：draw-mode 下 Esc 取消 draft / 退出绘图
    window.addEventListener('keydown', this.onKeyDown)
    this.loop()
  }

  detach() {
    if (!this.attached && !this.canvas) return
    this.attached = false
    const c = this.canvas
    if (c) {
      c.removeEventListener('wheel', this.onWheel)
      c.removeEventListener('pointermove', this.onPointerMove)
      c.removeEventListener('pointerleave', this.onPointerLeave)
      c.removeEventListener('pointerdown', this.onPointerDown)
      c.removeEventListener('pointercancel', this.onPointerCancel)
      c.removeEventListener('pointerup', this.onPointerUp)
      c.removeEventListener('dblclick', this.onReset)
    }
    window.removeEventListener('pointerup', this.onPointerUp)
    window.removeEventListener('keydown', this.onKeyDown)
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.footprintGpu?.detach()
    this.footprintGpu = null
    this.heatGpu?.detach()
    this.heatGpu = null
    this.heatGpuCanvas = null
    this.heatRasterCanvas = null
    this.heatRasterCtx = null
    this.canvas = null
    this.ctx = null
    this.telemetry.clear(this.rendererId)
  }
  /**
   * Renderer Doctrine（issue #10 P0.5 §8）统一调试接口：resize/setData/appendData/draw/clear/
   * destroy/getDebugStats 中的最后一项——本引擎的 resize 由内部 draw() 按 canvas 尺寸自适应完成，
   * setData/appendData 对应 setBars/pushBookSample/pushPrints，clear/destroy 对应 detach()。
   * 验收要求"给数字不给感觉"：宿主的 debug 面板直接展示这里返回的真实计数，不做美化。
   */
  /** 只读：当前 bar 宽度（px）。宿主状态栏/测试可读，缩放只通过 setOptions/reset/手势改。 */
  get barWidth(): number {
    return this.barW
  }

  /** 只读：当前平移 offset（距最右端回看的 bar 数）。 */
  get viewOffset(): number {
    return this.offset
  }

  getDebugStats(): RendererDebugStats {
    return {
      objectCount: this.objectCount,
      lastDrawMs: this.lastDrawMs,
      cpuTimeMs: this.cpuTimeMs,
      gpuTimeMs: this.gpuTimeMs,
      droppedFrames: this.droppedFrames,
      memoryHint: readMemoryHint(),
    }
  }

  /* ---------- 数据面 ---------- */

  setBars(bars: FootprintBar[], tickHint: number) {
    this.bars = bars
    // tick 推导：数据自证优先，外部 hint/当前值兜底（见 scale.ts#deriveTick 详细注释）。
    this.tick = deriveTick(bars, tickHint, this.tick)
    // 丢弃已滚出窗口的热力列（ring 不支持任意删，做整体压缩：只保留 alive 时间戳的列）。
    // 符号切换时旧符号列若带重叠时间戳会污染新图，必须按 alive 集裁掉（行为对齐旧的 Map 删除）。
    this.pruneHeatToAlive(bars)
    // bar 身份已变，聚合视图整体失效
    this.groupingCache.clear()
    this.npocCache = null
    this.cvdCache = null
    this.signalCache = null
    // 平移/缩放不重分桶：profile 只在数据变更时重建
    this.vp = this.showVolumeProfile ? buildVolumeProfile(bars, this.tick) : null
    this.invalidate()
  }

  /**
   * 当前挂单簿采样 → 累积进当前 bar 的热力列（按 bar 平均，均值=各档量/n）。
   * bar 推进时落一列（push 新列）；保留「实时 bar 不满高」不变式——渲染时每个 bar 的
   * 热力价格范围仍被钳制到其 [low, high] ±1.5 tick（见 draw() 热力层）。
   */
  pushBookSample(book: OrderBook, barTime: number) {
    let col = this.heatCol && this.heatTs === barTime ? this.heatCol : null
    if (!col) {
      // 新 bar 落列（或 feed 从网格/深度模式切回每 bar 模式）
      col = this.heatBuffer.push(barTime, this.last)
      this.heatTs = barTime
      this.heatCol = col
      this.heatDepthMode = false
      this.heatFixedGrid = false
    }
    col.n += 1
    const tick = this.tick
    const key = (price: number) => Math.round(price / tick) * tick
    for (const [price, qty] of book.bids) addLevel(col, key(price), qty, 0)
    for (const [price, qty] of book.asks) addLevel(col, key(price), 0, qty)
    // colMax 此刻是"原始累加峰值"；除以 n 得到"平均峰值"——与渲染值（lv/n）同量纲，
    // 自适应归一化基准才不会被采样次数放偏（加 scan 重算，不信任 addLevel 的增量值）。
    let peak = 0
    col.levels.forEach(({ bid, ask }) => {
      const m = bid > ask ? bid : ask
      if (m > peak) peak = m
    })
    col.colMax = peak / col.n
    this.heatDataVersion += 1
    this.invalidate()
  }

  /**
   * 批量导入一整张热力网格（对齐参考库 setHeatmap 的 API 面）：清空既有列，按 rows×cols
   * 网格重建。data 为扁平数组，每格两个值 [bid, ask]，共 rows*cols*2 项。网格视为"已平均"
   * （n=1），渲染走固定 60 行网格、按时间右对齐横跨绘图区（heatFixedGrid 模式）。
   */
  setHeatmap(
    data: ArrayLike<number>,
    rows: number,
    cols: number,
    priceMin: number,
    priceMax: number,
    timeStart: number,
    timeEnd: number,
  ) {
    const r = Math.max(1, Math.round(rows))
    const c = Math.max(1, Math.round(cols))
    if (this.heatBuffer.capacity < c) this.heatBuffer.setCapacity(c)
    this.heatBuffer.clear()
    this.heatCol = null
    this.heatTs = -1
    this.heatDepthMode = false
    this.heatFixedGrid = true
    this.heatGridRows = r
    const priceStep = r > 1 ? (priceMax - priceMin) / (r - 1) : 0
    const timeStep = c > 1 ? (timeEnd - timeStart) / (c - 1) : 0
    for (let ci = 0; ci < c; ci++) {
      const col = this.heatBuffer.push(timeStart + ci * timeStep, this.last)
      col.n = 1
      for (let ri = 0; ri < r; ri++) {
        const o = (ci * r + ri) * 2
        const bid = data[o]
        const ask = data[o + 1]
        if (bid > 0 || ask > 0) addLevel(col, priceMin + ri * priceStep, bid, ask)
      }
    }
    this.heatDataVersion += 1
    this.invalidate()
  }

  /**
   * 追加一列热力列（历史/网格增量入口）：levels 为 [price, bid, ask] 三元组列表。
   * time 缺省取当前时间（秒，与 bar.time 同量纲）。进入 heatFixedGrid 模式。
   */
  appendHeatmapColumn(levels: readonly (readonly [price: number, bid: number, ask: number])[], time?: number) {
    const ts = typeof time === 'number' ? time : Date.now() / 1000
    const col = this.heatBuffer.push(ts, this.last)
    col.n = 1
    const tick = this.tick
    for (const [price, bid, ask] of levels) {
      if (bid <= 0 && ask <= 0) continue
      addLevel(col, Math.round(price / tick) * tick, bid, ask)
    }
    this.heatCol = null
    this.heatTs = -1
    this.heatDepthMode = false
    this.heatFixedGrid = true
    this.heatDataVersion += 1
    this.invalidate()
  }

  /**
   * 深度增量更新（~4Hz 档）：[price, size, isAsk]。连续更新写入同一个"当前深度列"（Bookmap
   * 语义：最右列 = 实时深度快照）；size=0 表示该价位撤单移除。与 pushBookSample 互斥——
   * 一旦走 pushDepth，热力进入网格/深度模式，每次调用把当前列当作绝对深度重写。
   */
  pushDepth(updates: readonly DepthUpdate[]) {
    let col = this.heatCol && this.heatDepthMode ? this.heatCol : null
    if (!col) {
      col = this.heatBuffer.push(Date.now() / 1000, this.last)
      this.heatTs = -1
      this.heatCol = col
      this.heatDepthMode = true
      this.heatFixedGrid = true
      col.n = 1
    }
    const tick = this.tick
    for (const [price, size, isAsk] of updates) {
      const p = Math.round(price / tick) * tick
      if (size <= 0) {
        const lv = col.levels.get(p)
        if (lv) {
          col.levels.delete(p)
          col.pool.push(lv) // 回收到对象池，避免撤单反复建 HeatLevel
        }
        continue
      }
      addLevel(col, p, isAsk ? 0 : size, isAsk ? size : 0)
    }
    // 重算峰值（绝对深度，n=1）
    let peak = 0
    col.levels.forEach(({ bid, ask }) => {
      const m = bid > ask ? bid : ask
      if (m > peak) peak = m
    })
    col.colMax = peak
    this.heatDataVersion += 1
    this.invalidate()
  }

  /** 挂单墙：全量替换本帧/本窗口要强调的墙。渲染时按 size 取前 wallsMax 个。 */
  pushWalls(walls: readonly Wall[]) {
    this.walls = walls.slice(0, this.wallsMax)
    this.invalidate()
  }

  /** ring 压缩：裁掉不在 alive 时间戳集合里的热力列（保持列的相对顺序）。 */
  private pruneHeatToAlive(bars: FootprintBar[]) {
    if (this.heatBuffer.size === 0) return
    const alive = new Set<number>()
    for (const b of bars) alive.add(b.time)
    let stale = false
    for (let i = 0; i < this.heatBuffer.size; i++) {
      const col = this.heatBuffer.at(i)
      if (col && !alive.has(col.ts)) {
        stale = true
        break
      }
    }
    if (!stale) return
    const next = new HeatmapRingBuffer(this.heatBuffer.capacity)
    this.heatBuffer.forEach((col) => {
      if (!alive.has(col.ts)) return
      const moved = next.push(col.ts, col.lastPrice)
      moved.levels = col.levels
      moved.pool = col.pool
      moved.n = col.n
      moved.colMax = col.colMax
    })
    this.heatBuffer = next
    this.heatDataVersion += 1
  }

  pushPrints(prints: PrintInput[], barTime: number) {
    const printsCap = this.opts.maxTickBubbles - 30 // 保留的近期大单数上限（长时间运行后滚掉旧气泡）；90 = token(120) 的既有历史值，此处保留原有更保守的上限，未改变运行时行为
    for (const p of prints) {
      if (p.size < this.bubbleMinSize) continue
      this.prints.push({ barTime, price: p.price, size: p.size, side: p.side })
    }
    if (this.prints.length > printsCap) this.prints.splice(0, this.prints.length - printsCap)
    this.invalidate()
  }

  setLast(price: number) {
    this.last = price
    this.invalidate()
  }

  setVwap(v: number) {
    this.vwap = v
    this.invalidate()
  }

  /** issue #8：大单气泡阈值 / 每 bar 气泡上限的实例覆盖入口——只传变化的字段即可，未传字段保持现值不变 */
  setOptions(opts: Partial<EngineOptions>) {
    if (typeof opts.bubbleMinSize === 'number') this.bubbleMinSize = opts.bubbleMinSize
    if (typeof opts.bubblesPerBar === 'number') this.bubblesPerBar = opts.bubblesPerBar
    if (typeof opts.footprintPriceGrouping === 'number') {
      // 0 = 自动（按格高推导，见 draw()）；≥1 手动倍数
      const next = Math.max(0, Math.round(opts.footprintPriceGrouping))
      if (next !== this.footprintPriceGrouping) {
        this.footprintPriceGrouping = next
        if (next >= 1) this.effGrouping = next
        this.groupingCache.clear()
      }
    }
    if (typeof opts.showDeltaPane === 'boolean') this.showDeltaPane = opts.showDeltaPane
    if (typeof opts.showCvdPane === 'boolean') this.showCvdPane = opts.showCvdPane
    if (typeof opts.showVolumePane === 'boolean') this.showVolumePane = opts.showVolumePane
    if (typeof opts.showSignals === 'boolean') this.showSignals = opts.showSignals
    if (typeof opts.cvdReliableMin === 'number') this.cvdReliableMin = Math.max(1, Math.round(opts.cvdReliableMin))
    if (opts.signalOptions && typeof opts.signalOptions === 'object') {
      this.signalOptions = { ...this.signalOptions, ...opts.signalOptions }
    }
    if (typeof opts.showImbalance === 'boolean') this.showImbalance = opts.showImbalance
    if (opts.imbalanceMethod === 'diagonal' || opts.imbalanceMethod === 'horizontal') {
      this.imbalanceMethod = opts.imbalanceMethod
    }
    if (typeof opts.imbalanceRatio === 'number') this.imbalanceRatio = Math.max(1, opts.imbalanceRatio)
    if (typeof opts.stackedImbalanceMinCount === 'number') {
      this.stackedImbalanceMinCount = Math.max(1, Math.round(opts.stackedImbalanceMinCount))
    }
    if (typeof opts.imbalanceMaxAge === 'number') {
      this.imbalanceMaxAge = Math.max(0, Math.round(opts.imbalanceMaxAge))
    }
    if (typeof opts.showVolumeProfile === 'boolean') {
      this.showVolumeProfile = opts.showVolumeProfile
      // 重新开启时若无缓存 profile，则重建（与 setBars 同款规则）
      if (opts.showVolumeProfile && !this.vp && this.bars.length) {
        this.vp = buildVolumeProfile(this.bars, this.tick)
      }
    }
    if (typeof opts.volumeProfileWidth === 'number') {
      this.volumeProfileWidth = Math.max(20, Math.round(opts.volumeProfileWidth))
    }
    if (typeof opts.showHeatmap === 'boolean') this.showHeatmap = opts.showHeatmap
    if (opts.heatmapColorScheme === 'rg' || opts.heatmapColorScheme === 'by' || opts.heatmapColorScheme === 'br' || opts.heatmapColorScheme === 'mono') {
      this.heatmapColorScheme = opts.heatmapColorScheme
    }
    if (opts.heatmapIntensityMode === 'adaptive' || opts.heatmapIntensityMode === 'max') {
      this.heatmapIntensityMode = opts.heatmapIntensityMode
    }
    if (typeof opts.heatmapIntensityPercentile === 'number') {
      this.heatmapIntensityPercentile = Math.min(1, Math.max(0.5, opts.heatmapIntensityPercentile))
    }
    if (typeof opts.heatmapAlphaMin === 'number') {
      this.heatmapAlphaMin = Math.min(1, Math.max(0, opts.heatmapAlphaMin))
    }
    if (typeof opts.heatmapAlphaMax === 'number') {
      this.heatmapAlphaMax = Math.min(1, Math.max(0, opts.heatmapAlphaMax))
    }
    if (typeof opts.heatmapColumnDecay === 'number') {
      this.heatmapColumnDecay = Math.min(1, Math.max(0, opts.heatmapColumnDecay))
    }
    if (typeof opts.wallsMax === 'number') {
      this.wallsMax = Math.max(0, Math.round(opts.wallsMax))
      if (this.walls.length > this.wallsMax) this.walls = this.walls.slice(0, this.wallsMax)
    }
    if (typeof opts.drawingLineWidth === 'number') {
      this.drawingStyle = { ...this.drawingStyle, lineWidth: opts.drawingLineWidth }
    }
    if (typeof opts.drawingMarkerSize === 'number') {
      this.drawingStyle = { ...this.drawingStyle, markerSize: opts.drawingMarkerSize }
    }
    if (opts.drawingColor !== undefined) {
      this.drawingStyle = { ...this.drawingStyle, color: opts.drawingColor }
    }
    if (opts.clusterKind === 'bidAsk' || opts.clusterKind === 'volume' || opts.clusterKind === 'delta') {
      this.clusterKind = opts.clusterKind
    }
    if (opts.cellShape === 'basic' || opts.cellShape === 'advanced') this.cellShape = opts.cellShape
    if (opts.footprintColors && opts.footprintColors in FOOTPRINT_PALETTES) this.footprintColors = opts.footprintColors
    if (typeof opts.colorIntensity === 'number') this.colorIntensity = Math.min(150, Math.max(50, opts.colorIntensity))
    if (opts.fontSizeKey && opts.fontSizeKey in FOOTPRINT_FONT_PX) this.fontSizeKey = opts.fontSizeKey
    if (opts.volumeUnit === 'usd' || opts.volumeUnit === 'coin') this.volumeUnit = opts.volumeUnit
    if (opts.volumeColoring === 'mono' || opts.volumeColoring === 'deltaTinted') this.volumeColoring = opts.volumeColoring
    if (typeof opts.showFooter === 'boolean') this.showFooter = opts.showFooter
    if (opts.clusterScaling === 'visibleRange' || opts.clusterScaling === 'datapoint' || typeof opts.clusterScaling === 'object') {
      this.clusterScaling = opts.clusterScaling
    }
    if (typeof opts.showNakedPoc === 'boolean') {
      this.showNakedPoc = opts.showNakedPoc
    }
    this.invalidate()
  }

  setTheme(t: Partial<EngineTheme>) {
    this.theme = { ...this.theme, ...t }
    this.invalidate()
  }

  /* ---------- Phase 4.1 绘图 API ---------- */

  /** 进入 draw-mode：后续指针点按放置锚点、拖手柄、Esc 取消；draw-mode 压制 pan/zoom。 */
  startDrawing(tool: DrawingTool, style?: DrawingStyle) {
    this.drawMode = tool
    this.draft = null
    this.draftPreview = null
    if (style) this.drawingStyle = { ...this.drawingStyle, ...style }
    this.onDrawModeChange?.(true)
    this.invalidate()
  }

  /** 退出 draw-mode 并丢弃未完成的 draft。 */
  cancelDrawing() {
    this.drawMode = null
    this.draft = null
    this.draftPreview = null
    this.dragHandle = null
    this.dragHandlePointerId = null
    this.onDrawModeChange?.(false)
    this.invalidate()
  }

  /** 当前是否处于 draw-mode（宿主工具栏可据此切换按钮高亮）。 */
  get drawingActive(): boolean {
    return this.drawMode !== null
  }

  /** 全量替换 drawings（导入/恢复）：深拷贝，避免宿主后续 mutate 污染引擎内部数组。 */
  setDrawings(drawings: readonly OfcDrawing[]) {
    this.drawings = drawings.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) }))
    this.invalidate()
  }

  /** 导出深拷贝，供宿主序列化/持久化。 */
  exportDrawings(): OfcDrawing[] {
    return this.drawings.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) }))
  }

  /** 导入（与 setDrawings 同义，命名对齐参考库 importDrawings 的 API 面）。 */
  importDrawings(drawings: readonly OfcDrawing[]) {
    this.setDrawings(drawings)
  }

  /** 清空全部 drawings（含未完成 draft）。 */
  clearDrawings() {
    this.drawings = []
    this.draft = null
    this.draftPreview = null
    this.invalidate()
  }

  /** 覆盖绘图样式（颜色/线宽/标记尺寸）；只传变化的字段。 */
  setDrawingStyle(style: DrawingStyle) {
    this.drawingStyle = { ...this.drawingStyle, ...style }
    this.invalidate()
  }

  /** 注册绘图变更回调：用户画线/拖手柄/清除时通知宿主（用于持久化）。传 null 解绑。 */
  setOnDrawingsChange(listener: ((drawings: OfcDrawing[]) => void) | null) {
    this.onDrawingsChange = listener
  }

  /** 注册 draw-mode 开关回调（Esc 退出时同步宿主工具栏高亮）。传 null 解绑。 */
  setOnDrawModeChange(listener: ((active: boolean) => void) | null) {
    this.onDrawModeChange = listener
  }

  /** clusterKind 变更回调（键盘 1-4 快捷键触发；setOptions 传入的变更不回调，避免宿主回环） */
  setOnClusterKindChange(listener: ((kind: ClusterKind) => void) | null) {
    this.onClusterKindChange = listener
  }

  /** 当前 Footprint 聚类模式 */
  get clusterMode(): ClusterKind {
    return this.clusterKind
  }

  /** Footprint 色板（PRD v2 §5）：inherit = 跟随主题蜡烛色；reversed = Default 买卖互换 */
  private footprintPalette(): { sell: string; buy: string; neutral: string } {
    const t = this.theme
    if (this.footprintColors === 'inherit') return { sell: t.down, buy: t.up, neutral: FOOTPRINT_PALETTES.mono.neutral }
    return FOOTPRINT_PALETTES[this.footprintColors]
  }

  /** 当前 bars 的 Naked POC 状态（PRD §2.3：POC 价格未被后续任意 bar 的 [low, high] 覆盖即 naked）。
   *  对全部已加载 bars 判定（不只可见窗口——否则向左平移时状态会随窗口漂移），最后一根 bar 天然 naked。
   *  O(n²) 最坏（全 naked），n≤500 时 <1ms；缓存按 bars 身份 + tick/grouping 键失效。 */
  private npocStatusMap(): Map<number, NPocEntry> {
    const key = `${this.tick}|${this.effGrouping}`
    if (this.npocCache && this.npocCache.bars === this.bars && this.npocCache.key === key) return this.npocCache.map
    const bars = this.bars
    const map = new Map<number, NPocEntry>()
    for (let i = 0; i < bars.length; i++) {
      const view = this.footprintViewOf(bars[i])
      if (!view.pocPrice) continue
      let entry: NPocEntry = { status: 'naked' }
      for (let j = i + 1; j < bars.length; j++) {
        const nb = bars[j]
        if (nb.low <= view.pocPrice && nb.high >= view.pocPrice) {
          entry = { status: 'filled', filledAt: nb.time }
          break
        }
      }
      map.set(bars[i].time, entry)
    }
    this.npocCache = { bars, key, map }
    return map
  }

  /** 取某根 bar 的足迹视图：grouping=1 直接返回原始 levels（零拷贝），>1 走聚合缓存。 */
  private footprintViewOf(b: FootprintBar): FootprintView {
    const key = `${this.tick}|${this.effGrouping}`
    if (key !== this.groupingKey) {
      this.groupingCache.clear()
      this.groupingKey = key
    }
    let view = this.groupingCache.get(b.time)
    if (!view) {
      view = groupFootprintLevels(b, this.tick, this.effGrouping)
      this.groupingCache.set(b.time, view)
      // 有界兜底：极端场景下可见窗口更换频繁时防止缓存无限增长
      if (this.groupingCache.size > 600) this.groupingCache.clear()
    }
    return view
  }

  /* ---------- 交互 ---------- */

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    // Phase 4.1：draw-mode 压制 zoom（绘图过程中滚动不缩放视图，避免锚点漂移）
    if (this.drawMode) return
    const next = this.barW * (e.deltaY > 0 ? 0.85 : 1.18)
    this.barW = Math.max(this.opts.barWidthMin, Math.min(this.opts.barWidthMax, next))
    this.invalidate()
  }

  private onPointerDown = (e: PointerEvent) => {
    e.preventDefault()
    const rect = this.canvas!.getBoundingClientRect()
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    // Phase 4.1：draw-mode 下指针只负责画（点放锚点/拖手柄），不做平移/捏合
    if (this.drawMode) {
      this.handleDrawModePointerDown(p, e)
      return
    }
    // 子面板分隔手柄：命中即进入拖高模式（不平移）
    const div = this.dividerAt(p.y)
    if (div && this.pointers.size === 0) {
      this.dragDivider = div.kind
      this.dividerStartY = p.y
      this.dividerStartH = this.paneHeights[div.kind]
      this.tryCapture(e)
      return
    }
    this.pointers.set(e.pointerId, p)
    if (this.pointers.size === 1) {
      // 单指（含鼠标）：进入拖拽平移
      this.dragPointerId = e.pointerId
      this.dragX = p.x
      this.dragOffset = this.offset
    } else if (this.pointers.size === 2) {
      this.beginPinch()
    }
    this.tryCapture(e)
  }

  /** 第二根指落下：记录捏合起始距离/barWidth/中点（平移锚点），取消单指拖拽 */
  private beginPinch() {
    const pts = [...this.pointers.values()]
    const d = pointerDistance(pts[0], pts[1])
    if (d === null) return
    this.pinchActive = true
    this.pinchStartDist = d
    this.pinchStartBarW = this.barW
    this.pinchStartMidX = pointerMidpoint(pts[0], pts[1])!.x
    this.pinchStartOffset = this.offset
    this.dragX = null
    this.dragPointerId = null
  }

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.canvas!.getBoundingClientRect()
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    this.hoverLock = null
    if (this.dragDivider) {
      const L = this.lastLayout
      const maxH = L ? Math.max(PANE_MIN_H, L.axisTop * PANE_MAX_RATIO) : 400
      this.paneHeights[this.dragDivider] = Math.min(maxH, Math.max(PANE_MIN_H, Math.round(this.dividerStartH - (p.y - this.dividerStartY))))
      this.invalidate()
      return
    }
    if (this.canvas?.style) this.canvas.style.cursor = this.dividerAt(p.y) ? 'row-resize' : ''
    this.pointers.set(e.pointerId, p)

    // Phase 4.1：拖拽已放置图形的锚点手柄（实时更新 time/price，pointerup 时统一通知宿主）
    if (this.dragHandle) {
      const v = this.currentView()
      if (v) {
        const time = v.timeAtPx(p.x)
        const price = v.priceAtPx(p.y)
        if (time !== null && price !== null) {
          const target = this.drawings.find((d) => d.id === this.dragHandle!.drawingId)
          const anchor = target?.anchors[this.dragHandle.anchorIndex]
          if (anchor) {
            anchor.time = time
            anchor.price = price
          }
        }
      }
      this.invalidate()
      return
    }

    // Phase 4.1：draw-mode 压制平移；trendline 首锚点落定后悬停预览第二点
    if (this.drawMode) {
      if (e.pointerType === 'mouse') this.hover = { x: p.x, y: p.y }
      const v = this.currentView()
      if (v && this.draft && this.draft.type === 'trendline') {
        const time = v.timeAtPx(p.x)
        const price = v.priceAtPx(p.y)
        this.draftPreview = time !== null && price !== null ? { time, price } : null
      }
      this.invalidate()
      return
    }

    if (this.pinchActive && this.pointers.size >= 2) {
      // 双指：距离 → barWidth 缩放；中点位移 → 平移
      const pts = [...this.pointers.values()]
      const d = pointerDistance(pts[0], pts[1])
      if (d !== null) {
        this.barW = Math.max(
          this.opts.barWidthMin,
          Math.min(this.opts.barWidthMax, this.pinchStartBarW * pinchFactor(this.pinchStartDist, d)),
        )
      }
      const mid = pointerMidpoint(pts[0], pts[1])
      if (mid) {
        const dBars = pixelDeltaToBars(mid.x - this.pinchStartMidX, this.barW)
        this.offset = clampPan(this.pinchStartOffset + dBars, this.bars.length)
      }
    } else if (this.dragPointerId === e.pointerId && this.dragX !== null) {
      // 单指拖拽（鼠标/单指触控共用）：沿用迁移前的整数 bar 换算与钳位铁律
      const dBars = Math.round((p.x - this.dragX) / this.barW)
      this.offset = clampPan(this.dragOffset + dBars, this.bars.length)
    }
    if (e.pointerType === 'mouse') this.hover = { x: p.x, y: p.y }
    this.invalidate()
  }

  private onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') {
      this.hover = null
      this.invalidate()
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    this.dragDivider = null
    this.pointers.delete(e.pointerId)
    if (this.pointers.size < 2) this.pinchActive = false
    if (e.pointerId === this.dragPointerId) {
      this.dragPointerId = null
      this.dragX = null
    }
    if (e.pointerId === this.dragHandlePointerId) {
      this.dragHandle = null
      this.dragHandlePointerId = null
      this.notifyDrawingsChange() // 手柄拖拽提交：此刻通知宿主持久化
    }
    if (e.pointerType !== 'mouse') this.hover = null
    this.invalidate()
  }

  private onPointerCancel = (e: PointerEvent) => {
    this.dragDivider = null
    this.pointers.delete(e.pointerId)
    if (this.pointers.size < 2) this.pinchActive = false
    if (e.pointerId === this.dragPointerId) {
      this.dragPointerId = null
      this.dragX = null
    }
    if (e.pointerId === this.dragHandlePointerId) {
      this.dragHandle = null
      this.dragHandlePointerId = null
      this.notifyDrawingsChange()
    }
    this.hover = null
    this.invalidate()
  }

  /** pointer capture：拖拽/捏合移出画布仍收得到 move/up；不可用则静默忽略，退回 window up */
  private tryCapture(e: PointerEvent) {
    const c = this.canvas
    if (c && typeof c.setPointerCapture === 'function') {
      try {
        c.setPointerCapture(e.pointerId)
      } catch {
        // 某些浏览器对已结束的 pointer 抛 InvalidStateError，忽略即可
      }
    }
  }

  private onReset = (e?: MouseEvent) => {
    if (this.drawMode) return // Phase 4.1：draw-mode 下双击不复位视图
    // 双击分隔手柄：复位子面板高度（RENDERING-SPEC §5），不动视图
    if (e && this.canvas) {
      const rect = this.canvas.getBoundingClientRect()
      if (this.dividerAt(e.clientY - rect.top)) {
        this.paneHeights = { delta: this.opts.deltaPaneHeight, cvd: this.opts.cvdPaneHeight, volume: this.opts.volumePaneHeight }
        this.invalidate()
        return
      }
    }
    this.barW = this.opts.barWidthDefault // 迁移前字面量 22 即 token 出厂默认值,此处行为不变
    this.offset = 0
    this.invalidate()
  }

  /** y 是否落在某个子面板分隔手柄上（±3px 容差） */
  private dividerAt(yPx: number): OfcPane | null {
    const L = this.lastLayout
    if (!L) return null
    for (const p of L.panes) {
      if (yPx >= p.dividerTop - 3 && yPx <= p.dividerTop + PANE_DIVIDER_H + 3) return p
    }
    return null
  }

  /** 把某根 bar 滚到可见窗口中央并把十字光标钉在其 price 上（宿主信号列表点击用） */
  jumpToBar(barIdx: number, price: number) {
    const L = this.lastLayout
    const visCount = L ? Math.max(1, Math.ceil(L.plotW / this.barW)) : 20
    const endIdx = Math.min(this.bars.length, barIdx + Math.ceil(visCount / 2))
    this.offset = clampPan(this.bars.length - endIdx, this.bars.length)
    this.hoverLock = { barIdx, price }
    this.invalidate()
  }

  /** 当前子面板高度（像素），供宿主持久化/测试 */
  get paneLayout(): { delta: number; cvd: number; volume: number } {
    return { ...this.paneHeights }
  }

  private invalidate() {
    this.dirty = true
  }

  private loop = () => {
    if (!this.attached || !this.canvas || !this.ctx) {
      this.raf = 0
      return
    }
    this.fpsEstimator.sample()
    if (this.dirty) {
      this.dirty = false
      const start = performance.now()
      this.draw()
      this.cpuTimeMs = performance.now() - start
      this.lastDrawMs = this.cpuTimeMs
      // 一帧预算 ~16.7ms（60fps）；超预算计为一次掉帧，供 DebugPanel 展示累计值
      if (this.lastDrawMs > 16.7) this.droppedFrames += 1
      this.telemetry.report(this.rendererId, this.opts.telemetryLabel, this.getDebugStats(), this.fpsEstimator.fps())
    }
    this.raf = requestAnimationFrame(this.loop)
    }

  /* ---------- 布局（RENDERING-SPEC §5：主图 flex:1 + Delta / CVD / Volume 子面板 + 4px 分隔手柄 + 底部时间轴） ---------- */

  /** 按画布尺寸算出主图/子面板/轴的像素布局。子面板总高封顶 60%，超出按比例压缩，主图永远拿到 ≥40%。 */
  private layoutOf(w: number, h: number): OfcLayout {
    const axisW = this.opts.axisWidth
    const axisH = this.opts.axisHeight
    const plotW = w - axisW
    const avail = h - axisH
    const defs: Array<{ kind: PaneKind; height: number }> = []
    if (this.showDeltaPane) defs.push({ kind: 'delta', height: this.paneHeights.delta })
    if (this.showCvdPane) defs.push({ kind: 'cvd', height: this.paneHeights.cvd })
    if (this.showVolumePane) defs.push({ kind: 'volume', height: this.paneHeights.volume })
    const dividers = defs.length * PANE_DIVIDER_H
    let sub = defs.reduce((s, d) => s + d.height, 0)
    const maxSub = Math.max(0, avail * PANE_MAX_RATIO - dividers)
    if (sub > maxSub && sub > 0) {
      const k = maxSub / sub
      for (const d of defs) d.height = Math.max(PANE_MIN_H, Math.floor(d.height * k))
      sub = defs.reduce((s, d) => s + d.height, 0)
    }
    const mainH = avail - sub - dividers
    const panes: OfcPane[] = []
    let top = mainH
    for (const d of defs) {
      panes.push({ kind: d.kind, dividerTop: top, top: top + PANE_DIVIDER_H, height: d.height })
      top += PANE_DIVIDER_H + d.height
    }
    return { w, h, plotW, mainH, panes, axisTop: avail, axisW, axisH }
  }

  /** 当前 bars 的 CVD 序列（PRD cvd-indicator.md），按 bars 身份 + reliableMin 缓存 */
  private cvdSeries(): CvdPoint[] {
    const key = `${this.cvdReliableMin}`
    if (this.cvdCache && this.cvdCache.bars === this.bars && this.cvdCache.key === key) return this.cvdCache.data
    const data = computeCvd(this.bars, this.cvdReliableMin)
    this.cvdCache = { bars: this.bars, key, data }
    return data
  }

  /** 全部 bars 的失衡圆点 + 6 种信号（PRD signal-markers.md），按 bars 身份 + tick/聚合/阈值缓存。
   *  聚合视图 > 1 时用聚合后的档位判定（与画面上的行一致）。 */
  private signalsOf(cvd: CvdPoint[]): { dots: ImbalanceDot[]; signals: Signal[] } {
    const key = [
      this.tick,
      this.effGrouping,
      this.imbalanceMethod,
      this.imbalanceRatio,
      this.stackedImbalanceMinCount,
      this.showSignals ? 1 : 0,
      JSON.stringify(this.signalOptions),
    ].join('|')
    if (this.signalCache && this.signalCache.bars === this.bars && this.signalCache.key === key) return this.signalCache.data
    const bars = this.bars
    const gbars: FootprintBar[] =
      this.effGrouping > 1
        ? bars.map((b) => {
            const v = this.footprintViewOf(b)
            return { ...b, levels: v.levels, pocPrice: v.pocPrice, pocVolume: v.pocVolume }
          })
        : bars
    const dots = computeImbalanceDots(gbars, {
      method: this.imbalanceMethod,
      ratio: this.imbalanceRatio,
      stackedMinCount: this.stackedImbalanceMinCount,
      maxAge: Math.max(this.imbalanceMaxAge, bars.length),
    })
    const signals = this.showSignals
      ? computeSignals(gbars, cvd, dots, this.tick * Math.max(1, this.effGrouping), {
          ...this.signalOptions,
          stackedMinCount: this.stackedImbalanceMinCount,
        })
      : []
    const data = { dots, signals }
    this.signalCache = { bars, key, data }
    return data
  }

  private draw() {
    const canvas = this.canvas!
    const ctx = this.ctx!
    const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (w < 40 || h < 40) return
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const t = this.theme
    // 先 clearRect 再铺底色：宿主主题的 --term-chart-bg 可能是 transparent（fillRect 透明色是 no-op），
    // 不清屏的话上一帧（例如 fixture lane 切到实时源之前画的几十根 bar）会永久残留在画布上。
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = t.bg
    ctx.fillRect(0, 0, w, h)
    // objectCount：粗略计数本帧将绘制的主要对象数（bar + 保留气泡），
    // 供 DebugPanel 展示"是否累积泄漏"的真实数字（不是 bars.length 的估算，是实际画的量级）。
    this.objectCount = this.bars.length + this.prints.length

    const L = this.layoutOf(w, h)
    this.lastLayout = L
    const AXIS_W = L.axisW
    const plotW = L.plotW
    const plotH = L.mainH
    const bars = this.bars
    if (!bars.length) {
      ctx.fillStyle = t.text
      ctx.font = '12px ui-monospace, monospace'
      ctx.fillText(this.opts.emptyText, 12, 24)
      return
    }
    if (plotW < 40 || plotH < 40) return

    // 可见窗口（右对齐 + 平移偏移）
    const visCount = Math.min(bars.length, Math.ceil(plotW / this.barW))
    const endIdx = bars.length - this.offset
    const startIdx = Math.max(0, endIdx - visCount)
    const vis = bars.slice(startIdx, endIdx)

    // 价格范围：只取可见 bar 的真实高低（+现价），留 4% padding。
    // 热力列刻意不参与定标——挂单簿深度覆盖 mid±30 档，远大于 bar 实际波幅，
    // 若纳入会把 y 轴撑到全簿范围，令进行中 bar 的热力列成为贯穿全图的满高巨柱。
    let lo = Infinity
    let hi = -Infinity
    for (const b of vis) {
      if (Number.isFinite(b.low) && b.low < lo) lo = b.low
      if (Number.isFinite(b.high) && b.high > hi) hi = b.high
    }
    if (Number.isFinite(this.last) && this.last > 0) {
      lo = Math.min(lo, this.last)
      hi = Math.max(hi, this.last)
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return
    const pad = (hi - lo) * 0.04 || this.tick * 4
    lo -= pad
    hi += pad
    const yOf = (l: number, h2: number) => (price: number) => plotH - ((price - l) / (h2 - l)) * plotH
    const rawCellH0 = Math.max(1, Math.abs(yOf(lo, hi)(lo) - yOf(lo, hi)(lo + this.tick)))
    // 自动档位合并（PRD §2.4 Tick Size 的自动档）：footprintPriceGrouping=0 时按"格高 ≥ footprintMinCellPx"
    // 选最小合并倍数，保证数字永远放得下；手动值 ≥1 原样使用。
    const grouping =
      this.footprintPriceGrouping >= 1
        ? this.footprintPriceGrouping
        : Math.max(1, Math.ceil(this.opts.footprintMinCellPx / rawCellH0))
    this.effGrouping = grouping
    // 聚合桶按 floor 对齐：最高档的格顶可比原始 high 高出 (grouping − 0.5) tick，价格范围要把这一截也留出来，
    // 否则最上一行格子被画布顶边切掉
    hi += (grouping - 0.5) * this.tick
    lo -= 0.5 * this.tick
    const y = yOf(lo, hi)
    const rawCellH = Math.max(1, Math.abs(y(lo) - y(lo + this.tick)))
    const cellH = rawCellH * grouping
    const xAt = (i: number) => plotW - (vis.length - i) * this.barW
    /** 档位价（聚合桶最低 tick 价）→ 单元格顶边 y；grouping=1 时即 y(p) − cellH/2 */
    const cellTop = (p: number) => y(p + (grouping - 0.5) * this.tick)
    /** 原始价 → 所在聚合桶的桶价（grouping=1 恒等） */
    const snap = (p: number) =>
      grouping > 1 ? Math.floor(Math.round(p / this.tick) / grouping) * grouping * this.tick : p
    const cvd = this.cvdSeries()
    const { signals } = this.signalsOf(cvd)
    const hoverIdx =
      this.hover && this.hover.x < plotW ? Math.floor(vis.length - (plotW - this.hover.x) / this.barW) : -1
    const visSignals: Array<{ s: Signal; i: number }> = []
    for (const s of signals) {
      if (s.kind === 'IMB' && !this.showImbalance) continue
      const i = s.barIdx - startIdx
      const iEnd = (s.endBarIdx ?? s.barIdx) - startIdx
      if (iEnd < 0 || i >= vis.length) continue
      visSignals.push({ s, i })
    }

    /* 1) 热力背景（Phase 1.4）——ring 列 → 固定 60 行网格，自适应强度归一化 + 色系 + 列衰减。
          每 bar 模式的热力价格范围钳制到 [low, high]±1.5 tick：挂单簿本身覆盖 mid±30 档，
          不钳制时进行中 bar 会画出满高热力柱（「实时 bar 不满高」不变式）。
          GPU 优先（独立 surface，合成在 footprint 格之下）；失败/不可用回退 Canvas2D。 */
    if (this.showHeatmap) this.renderHeatLayer(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt })
    // 挂单墙与热力层解耦：不依赖 heat ring 是否有数据（单独喂墙也要能画）
    if (this.walls.length) this.drawWalls(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt })

    /* 1.5) VRPOC 量分布侧栏（Phase 1.3）——画在足迹格之下、低透明度：右缘叠加不再盖住最新几根 bar 的数字。
          profile 在 setBars 时缓存，此处只做可见价格范围内的渲染；量柱宽 ∝ 桶量/最大桶量，
          POC 用 poc 色、价值区内用主升色、其余淡色。 */
    if (this.showVolumeProfile && this.vp && this.vp.bins.length) {
      const { bins, pocPrice, maxVol } = this.vp
      const paneW = this.volumeProfileWidth
      let binPxH = rawCellH
      if (bins.length >= 2) {
        const y0 = y(bins[0].price)
        const y1 = y(bins[1].price)
        if (Number.isFinite(y0) && Number.isFinite(y1)) binPxH = Math.max(1, Math.abs(y1 - y0))
      }
      for (const bin of bins) {
        const cy = y(bin.price)
        if (!Number.isFinite(cy) || cy < -binPxH || cy > plotH + binPxH) continue
        const bw = Math.round((bin.volume / maxVol) * paneW)
        if (bw < 1) continue
        ctx.fillStyle = bin.isPoc ? withAlpha(t.poc, 0.35) : bin.isVa ? withAlpha(t.up, 0.16) : withAlpha(t.text, 0.08)
        ctx.fillRect(plotW - bw, cy - binPxH / 2, bw, Math.max(1, binPxH - 1))
      }
      const pocY = y(pocPrice)
      if (Number.isFinite(pocY)) {
        ctx.strokeStyle = withAlpha(t.poc, 0.45)
        ctx.lineWidth = 1
        ctx.setLineDash([4, 4])
        line(ctx, 0, pocY, plotW, pocY)
        ctx.setLineDash([])
      }
    }

    /* 2) Footprint（PRD v2 footprint-panel.md §1–§5、§7；RENDERING-SPEC §3–§4）—— 复刻 TapeDelta 的"一根 bar"
          一根 bar = 影线（贯穿 high..low，画在 chip 之下）+ 居中的紧凑 chip 列 +（Advanced）实体外框 + footer `V:` / `D:`。
          bar 之间留白（≥ 25% barW），不画格线，不撑满 bar 宽。
          Cell Shape：basic = 等宽 chip、底色 alpha 随量（0.18 + 0.72 × 归一）；advanced = chip 宽随量、三档色 base / hi / POC。
          LOD：barW ≥ 64 且行高 ≥ 字高 + 2 → labels（数字 + footer）；barW ≥ 24 → blocks（只画 chip）；否则只画蜡烛。
          模式：bidAsk（中轴 spine，卖向左 / 买向右）、delta（单向条 + 带符号数）、volume（Mono 中性色 / Delta-tinted）。 */
    const pal = this.footprintPalette()
    const intensity = this.colorIntensity / 100
    const fontPx = FOOTPRINT_FONT_PX[this.fontSizeKey]
    const fpFamily = '"JetBrains Mono", ui-monospace, monospace'
    const rowPx = Math.max(1, cellH - 1) // 行高（chip 高），行间留 1px
    const lod: 'labels' | 'blocks' | 'candles' =
      this.barW < this.opts.lodBlocksMinBarWidth
        ? 'candles'
        : this.barW < this.opts.lodLabelsMinBarWidth || rowPx < fontPx + 2
          ? 'blocks'
          : 'labels'
    const gap = Math.max(6, this.barW * 0.25)
    const chipW = Math.max(4, Math.min(this.barW - gap, this.opts.chipMaxWidth))
    const chipMin = Math.min(this.opts.chipMinWidth, chipW)
    const shape = this.cellShape
    const mode = this.clusterKind
    const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
    const clampA = (a: number) => Math.min(1, Math.max(0.12, a))
    /** basic：底色 alpha 随量 */
    const basicAlpha = (norm: number) => clampA((0.18 + 0.72 * clamp01(norm)) * intensity)
    /** advanced：三档 base 0.55 / hi 0.8（≥ 70% 分位）/ POC 0.55 + 金色描边 */
    const tierAlpha = (norm: number, isPoc: boolean) => clampA((isPoc ? 0.55 : norm >= 0.7 ? 0.8 : 0.55) * intensity)
    const unitOf = (qty: number, price: number) => (this.volumeUnit === 'usd' ? qty * price : qty)
    const fmtUnit = (v: number) => (this.volumeUnit === 'usd' ? fmtNotional(v) : fmtCoin(v))
    const npocMap = this.showNakedPoc ? this.npocStatusMap() : null
    const gpu = this.footprintGpu
    const gpuAttempted = gpu?.isReady === true
    // 可见范围最大档量：只用于 GPU 脉冲 activity（chip 底色一律按本 bar 归一，PRD v2 §3）
    let globalMaxTotal = 0
    for (const b of vis) {
      for (const lv of this.footprintViewOf(b).levels) {
        const total = lv.bidVolume + lv.askVolume
        if (total > globalMaxTotal) globalMaxTotal = total
      }
    }

    type Row = {
      price: number
      y: number
      h: number
      bid: number
      ask: number
      total: number
      delta: number
      nb: number
      na: number
      nt: number
      nd: number
      isPoc: boolean
      npoc: NPocEntry | undefined
    }
    type Fill = { x: number; y: number; w: number; h: number; side: 0 | 1 | 2; alpha: number; activity: number; phase: number }
    type Outline = { x: number; y: number; w: number; h: number; color: string; width: number }
    type Text = { x: number; y: number; s: string; align: CanvasTextAlign; color: string; font: string }
    const fills: Fill[] = []
    const outlines: Outline[] = []
    const texts: Text[] = []

    // ① 影线 + （candles LOD）细蜡烛：所有 bar 先画，压在 chip 之下
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const cx = Math.round(xAt(i) + this.barW / 2) + 0.5
      const col = b.close >= b.open ? t.up : t.down
      ctx.strokeStyle = withAlpha(col, 0.9)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx, y(b.high))
      ctx.lineTo(cx, y(b.low))
      ctx.stroke()
      if (lod === 'candles') {
        const bw = Math.max(2, Math.round(this.barW * 0.6))
        const top = y(Math.max(b.open, b.close))
        const bot = y(Math.min(b.open, b.close))
        ctx.strokeRect(cx - bw / 2, Math.round(top) + 0.5, bw, Math.max(1, Math.round(bot - top)))
      }
    }

    if (lod !== 'candles') {
      for (let i = 0; i < vis.length; i++) {
        const b = vis[i]
        const view = this.footprintViewOf(b)
        const x = xAt(i)
        const cx = x + this.barW / 2
        const chipX = cx - chipW / 2
        const npoc = npocMap?.get(b.time)

        let barMaxTotal = 0
        let barMaxSide = 0
        let barMaxAbsDelta = 0
        for (const lv of view.levels) {
          const total = lv.askVolume + lv.bidVolume
          if (total > barMaxTotal) barMaxTotal = total
          const side = lv.bidVolume > lv.askVolume ? lv.bidVolume : lv.askVolume
          if (side > barMaxSide) barMaxSide = side
          const ad = Math.abs(lv.askVolume - lv.bidVolume)
          if (ad > barMaxAbsDelta) barMaxAbsDelta = ad
        }
        const rows: Row[] = []
        let lowestBottom = -Infinity
        for (const lv of view.levels) {
          const total = lv.bidVolume + lv.askVolume
          if (!total) continue
          const yy = cellTop(lv.price)
          const r: Row = {
            price: lv.price,
            y: yy,
            h: rowPx,
            bid: lv.bidVolume,
            ask: lv.askVolume,
            total,
            delta: lv.askVolume - lv.bidVolume,
            nb: barMaxSide > 0 ? lv.bidVolume / barMaxSide : 0,
            na: barMaxSide > 0 ? lv.askVolume / barMaxSide : 0,
            nt: barMaxTotal > 0 ? total / barMaxTotal : 0,
            nd: barMaxAbsDelta > 0 ? Math.abs(lv.askVolume - lv.bidVolume) / barMaxAbsDelta : 0,
            isPoc: lv.price === view.pocPrice,
            npoc,
          }
          rows.push(r)
          if (yy + rowPx > lowestBottom) lowestBottom = yy + rowPx
        }
        if (!rows.length) continue

        const activity = globalMaxTotal > 0 ? Math.min(1, barMaxTotal / globalMaxTotal) : 0
        const sideOf = (d: number): 0 | 1 | 2 => (d > 0 ? 1 : d < 0 ? 0 : 2)
        for (const r of rows) {
          const phase = ((Math.abs(r.price / this.tick) % 1) + 1) % 1
          const base = { y: r.y, h: r.h, activity, phase }
          if (shape === 'basic') {
            if (mode === 'bidAsk') {
              const half = chipW / 2
              fills.push({ ...base, x: chipX, w: half, side: 0, alpha: basicAlpha(r.nb) })
              fills.push({ ...base, x: chipX + half, w: chipW - half, side: 1, alpha: basicAlpha(r.na) })
            } else if (mode === 'delta') {
              fills.push({ ...base, x: chipX, w: chipW, side: sideOf(r.delta), alpha: basicAlpha(r.nt) })
            } else {
              fills.push({ ...base, x: chipX, w: chipW, side: this.volumeColoring === 'mono' ? 2 : sideOf(r.delta), alpha: basicAlpha(r.nt) })
            }
            if (r.isPoc) outlines.push({ x: chipX, y: r.y, w: chipW, h: r.h, color: t.pocMarker, width: 1 })
          } else {
            // advanced：宽随量
            if (mode === 'bidAsk') {
              const half = chipW / 2
              if (r.bid > 0) {
                const bw = Math.max(chipMin / 2, r.nb * half)
                fills.push({ ...base, x: cx - bw, w: bw, side: 0, alpha: tierAlpha(r.nb, r.isPoc) })
              }
              if (r.ask > 0) {
                const aw = Math.max(chipMin / 2, r.na * half)
                fills.push({ ...base, x: cx, w: aw, side: 1, alpha: tierAlpha(r.na, r.isPoc) })
              }
              if (r.isPoc) outlines.push({ x: cx - half, y: r.y, w: chipW, h: r.h, color: t.pocMarker, width: 1 })
            } else if (mode === 'delta') {
              const w = chipMin + r.nd * (chipW - chipMin)
              const side = sideOf(r.delta)
              fills.push({ ...base, x: cx - w / 2, w, side, alpha: tierAlpha(r.nt, r.isPoc) })
              if (r.isPoc) outlines.push({ x: cx - w / 2, y: r.y, w, h: r.h, color: t.pocMarker, width: 1 })
            } else {
              const w = chipMin + r.nt * (chipW - chipMin)
              fills.push({ ...base, x: cx - w / 2, w, side: this.volumeColoring === 'mono' ? 2 : sideOf(r.delta), alpha: tierAlpha(r.nt, r.isPoc) })
              if (r.isPoc) outlines.push({ x: cx - w / 2, y: r.y, w, h: r.h, color: t.pocMarker, width: 1 })
            }
          }
          // 附加：Naked POC（Flowsurface 语义，默认关）——POC chip 橙色粗边；Filled 细边
          if (r.isPoc && this.showNakedPoc && r.npoc) {
            outlines.push({ x: chipX - 1, y: r.y - 1, w: chipW + 2, h: r.h + 2, color: t.nakedPoc, width: r.npoc.status === 'naked' ? 2 : 1 })
          }
        }

        // advanced：实体外框包住 open..close 范围内的 chip 列（1px 蜡烛方向色）
        if (shape === 'advanced') {
          const bodyTop = cellTop(snap(Math.max(b.open, b.close)))
          const bodyBot = cellTop(snap(Math.min(b.open, b.close))) + cellH
          outlines.push({ x: chipX - 1, y: bodyTop, w: chipW + 2, h: Math.max(2, bodyBot - bodyTop - 1), color: withAlpha(b.close >= b.open ? t.up : t.down, 0.9), width: 1 })
        }

        if (lod === 'labels') {
          const font = `${fontPx}px ${fpFamily}`
          const fits = (s: string, avail: number) => s.length * fontPx * 0.62 <= avail
          for (const r of rows) {
            const cy = r.y + r.h / 2
            if (mode === 'bidAsk') {
              const sb = fmtUnit(unitOf(r.bid, r.price))
              const sa = fmtUnit(unitOf(r.ask, r.price))
              if (shape === 'basic') {
                if (fits(sb, chipW / 2 - 2)) texts.push({ x: chipX + chipW / 4, y: cy, s: sb, align: 'center', color: t.fpText, font })
                if (fits(sa, chipW / 2 - 2)) texts.push({ x: chipX + (3 * chipW) / 4, y: cy, s: sa, align: 'center', color: t.fpText, font })
              } else {
                if (r.bid > 0 && fits(sb, chipW / 2)) texts.push({ x: cx - 3, y: cy, s: sb, align: 'right', color: t.fpText, font })
                if (r.ask > 0 && fits(sa, chipW / 2)) texts.push({ x: cx + 3, y: cy, s: sa, align: 'left', color: t.fpText, font })
              }
            } else if (mode === 'delta') {
              const s = fmtSigned(unitOf(r.delta, r.price), fmtUnit)
              if (fits(s, chipW - 4)) texts.push({ x: cx, y: cy, s, align: 'center', color: t.fpText, font })
            } else {
              const s = fmtUnit(unitOf(r.total, r.price))
              if (fits(s, chipW - 4)) texts.push({ x: cx, y: cy, s, align: 'center', color: t.fpText, font })
            }
          }
          // footer：bar 最低 chip 下 6px，两行 `V:` / `D:`（PRD v2 §7）
          if (this.showFooter) {
            let vol = 0
            let del = 0
            for (const r of rows) {
              vol += unitOf(r.total, r.price)
              del += unitOf(r.delta, r.price)
            }
            const fy = lowestBottom + 6
            const ffont = `10px ${fpFamily}`
            texts.push({ x: cx, y: fy + 5, s: `V: ${fmtUnit(vol)}`, align: 'center', color: t.labelText, font: ffont })
            texts.push({ x: cx, y: fy + 17, s: `D: ${fmtSigned(del, fmtUnit)}`, align: 'center', color: del > 0 ? pal.buy : del < 0 ? pal.sell : t.labelText, font: ffont })
          }
        }
      }
    }

    // ② 底色：GPU 实例（side 0/1）+ Canvas2D（中性 side 2 或 GPU 不可用）
    let gpuDrawn = false
    if (gpu && gpuAttempted && fills.length) {
      const gpuCells: InstancedFootprintCell[] = []
      for (const f of fills) {
        if (f.side === 2) continue
        gpuCells.push([f.x, f.y, f.w, f.h, f.side, f.alpha, f.activity, f.phase])
      }
      gpuDrawn = gpu.render(gpuCells, w, h, dpr, { up: pal.buy, down: pal.sell })
      if (gpuDrawn && gpu.canvas) {
        try {
          ctx.drawImage(gpu.canvas, 0, 0, w, h)
        } catch {
          gpu.detach()
          gpuDrawn = false
        }
      }
    }
    for (const f of fills) {
      if (gpuDrawn && f.side !== 2) continue
      ctx.fillStyle = withAlpha(f.side === 1 ? pal.buy : f.side === 0 ? pal.sell : pal.neutral, f.alpha)
      ctx.fillRect(f.x, f.y, f.w, f.h)
    }
    // ③ 描边（POC 金框 / 实体外框 / Naked POC）
    for (const o of outlines) {
      ctx.strokeStyle = o.color
      ctx.lineWidth = o.width
      ctx.strokeRect(o.x + 0.5, o.y + 0.5, Math.max(1, o.w - 1), Math.max(1, o.h - 1))
    }
    ctx.lineWidth = 1
    // ④ 文本
    ctx.textBaseline = 'middle'
    for (const tx of texts) {
      ctx.font = tx.font
      ctx.fillStyle = tx.color
      ctx.textAlign = tx.align
      ctx.fillText(tx.s, tx.x, tx.y)
    }

    /* 4) 大单气泡——每根 bar 只画最大的 bubblesPerBar 笔（issue #8 实例可覆盖，出厂默认取 token），
          否则长时间运行后累积的气泡会盖满足迹格；淡填充 + 细描边，不压数字 */
    const visTimes = new Map(vis.map((b, i) => [b.time, i]))
    const printsByBar = new Map<number, BigPrint[]>()
    for (const p of this.prints) {
      if (!visTimes.has(p.barTime)) continue
      const arr = printsByBar.get(p.barTime)
      if (arr) arr.push(p)
      else printsByBar.set(p.barTime, [p])
    }
    for (const [barTime, group] of printsByBar) {
      const i = visTimes.get(barTime)!
      const top = group.sort((a, b) => b.size - a.size).slice(0, this.bubblesPerBar)
      for (const p of top) {
        const r = Math.min(12, 3 + Math.sqrt(Math.max(0, p.size - this.bubbleMinSize)) * 0.4)
        ctx.beginPath()
        ctx.arc(xAt(i) + this.barW / 2, y(p.price), r, 0, Math.PI * 2)
        ctx.fillStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.16)
        ctx.fill()
        ctx.strokeStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.6)
        ctx.lineWidth = 1
        ctx.stroke()
      }
    }

    /* 5) VWAP / 现价线 */
    if (this.vwap > lo && this.vwap < hi) {
      ctx.strokeStyle = withAlpha(t.text, 0.7)
      ctx.setLineDash([2, 3])
      line(ctx, 0, y(this.vwap), plotW, y(this.vwap))
      ctx.setLineDash([])
      label(ctx, 'VWAP', plotW - 40, y(this.vwap) - 6, t.text)
    }
    if (this.last > lo && this.last < hi) {
      const yl = y(this.last)
      ctx.strokeStyle = t.accent
      ctx.setLineDash([4, 3])
      line(ctx, 0, yl, plotW, yl)
      ctx.setLineDash([])
      pricePill(ctx, plotW, yl, fmt(this.last, this.tick), t.accent, t.bg)
    }

    /* 6) 轴：右侧价格轴列（贯穿主图 + 子面板）+ 主图价格刻度/网格 */
    ctx.fillStyle = t.bg
    ctx.fillRect(plotW, 0, AXIS_W, h)
    ctx.strokeStyle = t.grid
    line(ctx, plotW + 0.5, 0, plotW + 0.5, L.axisTop)
    ctx.fillStyle = t.text
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    const steps = niceSteps(lo, hi, Math.max(3, Math.floor(plotH / 46)))
    for (const p of steps) {
      const yy = y(p)
      if (yy < 0 || yy > plotH) continue
      line2(ctx, 0, yy, plotW, yy, withAlpha(t.grid, 0.35))
      ctx.fillStyle = t.text
      ctx.fillText(fmt(p, this.tick), plotW + 6, yy)
    }

    /* 6.2) 子面板（RENDERING-SPEC §5；delta-histogram.md / cvd-indicator.md）——与主图同一 xAt，天然同步 */
    const paneP: PaneParams = { t, vis, startIdx, plotW, axisW: AXIS_W, w, barW: this.barW, xAt, hoverIdx, cvd, signals: visSignals, yMain: y }
    for (const pane of L.panes) this.renderPane(ctx, pane, paneP)

    /* 6.4) 底部时间轴 */
    ctx.fillStyle = t.bg
    ctx.fillRect(0, L.axisTop, w, L.axisH)
    ctx.strokeStyle = t.grid
    line(ctx, 0, L.axisTop + 0.5, w, L.axisTop + 0.5)
    ctx.fillStyle = t.text
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    const every = Math.max(1, Math.ceil(64 / this.barW))
    for (let i = 0; i < vis.length; i += every) {
      const d = new Date(vis[i].time * 1000)
      const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      ctx.fillText(tl, xAt(i) + this.barW / 2, L.axisTop + 5)
    }

    /* 6.5) 绘图层（Phase 4.1）——footprint/K线/气泡/轴之上、十字光标之下 */
    this.renderDrawingsLayer(ctx, { vis, lo, hi, plotW, plotH, xAt, y, barW: this.barW })

    /* 7) 十字光标 + tooltip（sub-pane-sync.md：竖线贯穿主图与全部子面板；横线只在指针所在区域） */
    if (this.hoverLock) {
      const i = this.hoverLock.barIdx - startIdx
      if (i >= 0 && i < vis.length) this.hover = { x: xAt(i) + this.barW / 2, y: Math.min(plotH - 1, Math.max(0, y(this.hoverLock.price))) }
    }
    if (this.hover && this.hover.x < plotW && this.hover.y < L.axisTop) {
      const { x, y: hy } = this.hover
      ctx.strokeStyle = withAlpha(t.text, 0.55)
      ctx.setLineDash([3, 3])
      line(ctx, x + 0.5, 0, x + 0.5, L.axisTop)
      const inMain = hy < plotH
      const pane = L.panes.find((p) => hy >= p.top && hy < p.top + p.height) ?? null
      if (inMain) line(ctx, 0, hy + 0.5, plotW, hy + 0.5)
      else if (pane) line(ctx, 0, hy + 0.5, plotW, hy + 0.5)
      ctx.setLineDash([])
      const idx = Math.floor(vis.length - (plotW - x) / this.barW)
      const b = vis[idx]
      if (b) {
        // 时间标签（跨面板共享）
        const d = new Date(b.time * 1000)
        const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
        ctx.font = '10px ui-monospace, monospace'
        const tw = ctx.measureText(tl).width + 10
        ctx.fillStyle = t.text
        ctx.fillRect(Math.min(plotW - tw, Math.max(0, x - tw / 2)), L.axisTop, tw, L.axisH)
        ctx.fillStyle = t.bg
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.fillText(tl, Math.min(plotW - tw / 2, Math.max(tw / 2, x)), L.axisTop + 5)
      }
      if (inMain) {
        const price = lo + (1 - hy / plotH) * (hi - lo)
        pricePill(ctx, plotW, hy, fmt(price, this.tick), t.text, t.bg)
        if (b) {
          const view = this.footprintViewOf(b)
          const snapped = Math.round(price / this.tick) * this.tick
          // 聚合档容差随 grouping 加宽：grouping=1 时仍等于 tick/2（与现状一致）
          const halfSpan = (this.tick * grouping) / 2
          const lv = view.levels.find((l) => Math.abs(l.price + ((grouping - 1) * this.tick) / 2 - snapped) <= halfSpan + 1e-9)
          const col = this.heatColumnOf(b.time)
          const lvHeat = col?.levels.get(snapped)
          const liq = lvHeat && col && col.n ? (lvHeat.bid > lvHeat.ask ? lvHeat.bid : lvHeat.ask) / col.n : 0
          const lines = [
            `O ${fmt(b.open, this.tick)}  H ${fmt(b.high, this.tick)}  L ${fmt(b.low, this.tick)}  C ${fmt(b.close, this.tick)}`,
            `Δ ${fmtDelta(b.delta)}  量 ${fmtQty(b.totalVolume)}  POC ${fmt(view.pocPrice, this.tick)}`,
            lv
              ? `${fmt(snapped, this.tick)}  卖${fmtQty(lv.bidVolume)} | 买${fmtQty(lv.askVolume)}  Δ${fmtDelta(lv.askVolume - lv.bidVolume)}  量${fmtQty(lv.bidVolume + lv.askVolume)}  挂单≈${Math.round(liq)}`
              : `${fmt(snapped, this.tick)}  挂单≈${Math.round(liq)}`,
          ]
          // PRD §2.3：悬停 POC 行显示 "POC: 价 | Naked/Filled | Total: 量"，Filled 追加 "Filled at: HH:MM"
          if (lv && lv.price === view.pocPrice) {
            const npoc = this.showNakedPoc ? this.npocStatusMap().get(b.time) : undefined
            const status = npoc?.status === 'naked' ? 'Naked' : npoc?.status === 'filled' ? 'Filled' : '—'
            lines.push(`POC: ${fmt(view.pocPrice, this.tick)} | ${status} | Total: ${fmtQty(view.pocVolume)}`)
            if (npoc?.status === 'filled' && npoc.filledAt) {
              const fd = new Date(npoc.filledAt * 1000)
              lines.push(`Filled at: ${String(fd.getHours()).padStart(2, '0')}:${String(fd.getMinutes()).padStart(2, '0')}`)
            }
          }
          // 本 bar 的信号（信号面板同款文案）
          for (const { s } of visSignals) {
            if (s.barIdx === startIdx + idx || (s.endBarIdx !== undefined && startIdx + idx >= s.barIdx && startIdx + idx <= s.endBarIdx)) {
              lines.push(`${s.kind}${s.side ? ` ${s.side}` : ''} @${fmt(s.price, this.tick)} · ${s.detail}`)
            }
          }
          tooltip(ctx, Math.min(x + 12, plotW - 232), Math.max(8, hy - 54), lines, t)
        }
      } else if (pane && b) {
        const gi = startIdx + idx
        const lines: string[] = []
        if (pane.kind === 'delta') {
          lines.push(`Bar ${gi} | Delta: ${fmtDelta(b.delta)} | Buy: ${fmtQty(b.askVolume)} | Sell: ${fmtQty(b.bidVolume)}`)
        } else if (pane.kind === 'cvd') {
          const c = cvd[gi]
          if (c) {
            const d = new Date(b.time * 1000)
            lines.push(
              `CVD: ${fmtDelta(c.cvd)}`,
              `Delta: ${fmtDelta(c.delta)}`,
              `Reliable: ${c.reliable ? 'Yes' : 'No'}`,
              `Bar: #${gi}`,
              `Time: ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
            )
          }
        } else {
          lines.push(`Bar ${gi} | Volume: ${fmtQty(b.totalVolume)} | Δ ${fmtDelta(b.delta)}`)
        }
        if (lines.length) tooltip(ctx, Math.min(x + 12, plotW - 232), Math.max(pane.top + 4, Math.min(hy - 10, pane.top + pane.height - 14 * lines.length - 12)), lines, t)
      }
    }

  }

  /** 子面板：分隔手柄 + 面板底 + 标签 + 内容 + 右轴刻度 */
  private renderPane(ctx: CanvasRenderingContext2D, pane: OfcPane, P: PaneParams) {
    const { t, vis, startIdx, plotW, barW, xAt, hoverIdx } = P
    const { top, height } = pane
    // 分隔手柄（4px 可拖动）
    ctx.fillStyle = t.paneBorder
    ctx.fillRect(0, pane.dividerTop, P.w, PANE_DIVIDER_H)
    ctx.fillStyle = withAlpha(t.text, this.dragDivider === pane.kind ? 0.6 : 0.25)
    ctx.fillRect(plotW / 2 - 12, pane.dividerTop + 1, 24, 2)
    // 面板底 + 上边框
    ctx.fillStyle = t.paneBg
    ctx.fillRect(0, top, P.w, height)
    ctx.fillStyle = t.paneBorder
    ctx.fillRect(0, top, P.w, 1)
    // 标签
    ctx.font = '500 10px system-ui, sans-serif'
    ctx.fillStyle = t.labelText
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillText(pane.kind === 'delta' ? 'DELTA' : pane.kind === 'cvd' ? 'CVD' : 'VOLUME', 8, top + 5)
    const padTop = 18
    const padBot = 4
    const innerTop = top + padTop
    const innerH = Math.max(4, height - padTop - padBot)
    const axisLabel = (yy: number, txt: string) => {
      ctx.font = '9px "JetBrains Mono", ui-monospace, monospace'
      ctx.fillStyle = t.labelText
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(txt, plotW + 6, yy)
    }

    if (pane.kind === 'delta') {
      let maxAbs = 0
      for (const b of vis) maxAbs = Math.max(maxAbs, Math.abs(b.delta))
      const half = innerH / 2
      const y0 = innerTop + half
      for (let i = 0; i < vis.length; i++) {
        const d = vis[i].delta
        if (!d || !maxAbs) continue
        const hgt = Math.max(1, (Math.abs(d) / maxAbs) * (half - 2))
        const x = xAt(i) + 0.5
        ctx.fillStyle = withAlpha(d > 0 ? t.up : t.down, i === hoverIdx ? 1 : 0.8)
        if (d > 0) ctx.fillRect(x, y0 - hgt, barW - 1, hgt)
        else ctx.fillRect(x, y0, barW - 1, hgt)
        if (i === hoverIdx) {
          ctx.strokeStyle = withAlpha(t.text, 0.9)
          ctx.lineWidth = 1
          ctx.strokeRect(x + 0.5, (d > 0 ? y0 - hgt : y0) + 0.5, barW - 2, hgt - 1)
        }
      }
      ctx.strokeStyle = t.zeroLine
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      line(ctx, 0, Math.round(y0) + 0.5, plotW, Math.round(y0) + 0.5)
      ctx.setLineDash([])
      if (maxAbs) {
        axisLabel(innerTop + 4, `+${fmtQty(maxAbs)}`)
        axisLabel(y0, '0')
        axisLabel(innerTop + innerH - 4, `-${fmtQty(maxAbs)}`)
      }
      return
    }

    if (pane.kind === 'volume') {
      let maxVol = 0
      for (const b of vis) maxVol = Math.max(maxVol, b.totalVolume)
      const base = innerTop + innerH
      for (let i = 0; i < vis.length; i++) {
        const b = vis[i]
        if (!b.totalVolume || !maxVol) continue
        const hgt = Math.max(1, (b.totalVolume / maxVol) * (innerH - 2))
        ctx.fillStyle = withAlpha(b.delta > 0 ? t.up : b.delta < 0 ? t.down : t.fpNeutral, i === hoverIdx ? 0.95 : 0.7)
        ctx.fillRect(xAt(i) + 0.5, base - hgt, barW - 1, hgt)
      }
      if (maxVol) axisLabel(innerTop + 4, fmtQty(maxVol))
      return
    }

    // CVD：折线（可靠段实线 / 不可靠段虚线 alpha 0.4，颜色随 delta 方向）+ 零线 + DIV 标记
    const pts: Array<{ x: number; y: number; c: CvdPoint }> = []
    let vmin = Infinity
    let vmax = -Infinity
    for (let i = 0; i < vis.length; i++) {
      const c = P.cvd[startIdx + i]
      if (!c) continue
      if (c.cvd < vmin) vmin = c.cvd
      if (c.cvd > vmax) vmax = c.cvd
    }
    if (!Number.isFinite(vmin)) return
    // 零线尽量居中（PRD §3.3）：0 落在 [min,max] 附近时按对称范围取，否则按数据范围取
    let rlo = vmin
    let rhi = vmax
    const span = Math.max(vmax - vmin, 1e-9)
    if (vmin <= span * 0.5 && vmax >= -span * 0.5) {
      const m = Math.max(Math.abs(vmin), Math.abs(vmax), 1e-9)
      rlo = -m
      rhi = m
    }
    const padV = (rhi - rlo) * 0.08 || 1
    rlo -= padV
    rhi += padV
    const yv = (v: number) => innerTop + (1 - (v - rlo) / (rhi - rlo)) * innerH
    for (let i = 0; i < vis.length; i++) {
      const c = P.cvd[startIdx + i]
      if (!c) continue
      pts.push({ x: xAt(i) + barW / 2, y: yv(c.cvd), c })
    }
    if (rlo < 0 && rhi > 0) {
      ctx.strokeStyle = t.cvdZero
      ctx.lineWidth = 1
      ctx.setLineDash([8, 4])
      line(ctx, 0, Math.round(yv(0)) + 0.5, plotW, Math.round(yv(0)) + 0.5)
      ctx.setLineDash([])
    }
    ctx.lineWidth = 1.5
    let lastColor = t.up
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1]
      const b = pts[k]
      const col = b.c.delta > 0 ? t.up : b.c.delta < 0 ? t.down : lastColor
      lastColor = col
      ctx.strokeStyle = withAlpha(col, b.c.reliable ? 1 : 0.4)
      ctx.setLineDash(b.c.reliable ? [] : [4, 4])
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.lineWidth = 1
    // DIV 标记：黄色三角在 CVD 点上 + 价格分叉处到 CVD 点的虚线连接（红=看跌 / 绿=看涨）
    for (const { s, i } of P.signals) {
      if (s.kind !== 'DIV' || i < 0 || i >= pts.length) continue
      const p = pts[i]
      const col = s.side === 'bear' ? t.sigDivBear : t.sigDivBull
      ctx.strokeStyle = withAlpha(col, 0.7)
      ctx.setLineDash([2, 2])
      line(ctx, p.x + 0.5, P.yMain(s.price), p.x + 0.5, p.y)
      ctx.setLineDash([])
      ctx.fillStyle = t.sigUa
      ctx.beginPath()
      if (s.side === 'bear') {
        ctx.moveTo(p.x, p.y - 2)
        ctx.lineTo(p.x - 4, p.y - 9)
        ctx.lineTo(p.x + 4, p.y - 9)
      } else {
        ctx.moveTo(p.x, p.y + 2)
        ctx.lineTo(p.x - 4, p.y + 9)
        ctx.lineTo(p.x + 4, p.y + 9)
      }
      ctx.closePath()
      ctx.fill()
    }
    if (hoverIdx >= 0 && hoverIdx < pts.length) {
      const p = pts[hoverIdx]
      ctx.fillStyle = t.text
      ctx.beginPath()
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    axisLabel(innerTop + 4, fmtDelta(rhi - padV))
    axisLabel(innerTop + innerH - 4, fmtDelta(rlo + padV))
  }

  /* ---------- 热力层（Phase 1.4） ---------- */

  /** 按 barTime 找热力列（每帧/每次悬停线性扫描 ring——列数 ≤ 256，代价可忽略） */
  private heatColumnOf(barTime: number): HeatColumn | null {
    for (let i = 0; i < this.heatBuffer.size; i++) {
      const col = this.heatBuffer.at(i)
      if (col && col.ts === barTime) return col
    }
    return null
  }

  /** 色系：rg=涨跌双色（bid 主升/ask 主跌），by=蓝/橙，br=蓝/红（PRD 热图色板），mono=单色密度 */
  private heatScheme(): { bid: string; ask: string } {
    const t = this.theme
    switch (this.heatmapColorScheme) {
      case 'by':
        return { bid: '#22d3ee', ask: '#fb923c' }
      case 'br':
        // PRD orderbook-heatmap.md §3.1：bid 蓝系 / ask 红系（中间色调）
        return { bid: '#1565c0', ask: '#c62828' }
      case 'mono':
        return { bid: '#4fc3f7', ask: '#4fc3f7' }
      default:
        return { bid: t.up, ask: t.down }
    }
  }

  /** 色系 → WebGPU 调色板（引擎不读 CSS 变量，色相固定） */
  private heatGpuPalette(scheme: { bid: string; ask: string }): VgpuHeatmapPalette {
    const rgb = (hex: string, fb: readonly [number, number, number]): [number, number, number] => {
      const m = /^#([0-9a-f]{6})$/i.exec(hex)
      if (!m) return [fb[0], fb[1], fb[2]]
      const n = parseInt(m[1], 16)
      return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
    }
    return { bid: rgb(scheme.bid, [0.3, 0.8, 0.5]), ask: rgb(scheme.ask, [0.9, 0.2, 0.3]), bg: [0, 0, 0] }
  }

  /** 2D 回退离屏光栅：懒创建、按 dpr 调整后备尺寸、CSS 坐标渲染。ctx 不可用返回 null（静默降级）。 */
  private ensureHeatRaster(
    cssW: number,
    cssH: number,
    dpr: number,
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
    if (!this.heatRasterCanvas) {
      if (typeof document === 'undefined') return null
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden', 'true')
      canvas.style.display = 'none'
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      this.heatRasterCanvas = canvas
      this.heatRasterCtx = ctx
    }
    const canvas = this.heatRasterCanvas
    const ctx = this.heatRasterCtx
    if (!ctx) return null
    const W = Math.max(1, Math.round(cssW * dpr))
    const H = Math.max(1, Math.round(cssH * dpr))
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W
      canvas.height = H
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    return { canvas, ctx }
  }

  /**
   * 热力背景主入口：ring 列 → 固定 HEATMAP_ROWS 行网格，自适应强度归一化 + 色系 + 列衰减。
   * 每 bar 模式（heatFixedGrid=false）slot=可见 bar 下标，与足迹格逐像素对齐；网格/深度模式
   * slot=距最新列下标，右对齐横跨绘图区。GPU 优先合成在 footprint 之下；失败/不可用回退 2D。
   */
  private renderHeatLayer(ctx: CanvasRenderingContext2D, P: HeatLayerParams) {
    const buf = this.heatBuffer
    if (buf.size === 0) return
    const { dpr, vis, lo, hi, plotW, plotH } = P
    const rowSpan = (hi - lo) / HEATMAP_ROWS
    const rowH = plotH / HEATMAP_ROWS
    const heatRow = (price: number) => {
      const r = Math.floor((hi - price) / rowSpan)
      return r >= 0 && r < HEATMAP_ROWS ? r : -1
    }
    const scaleBase = this.heatScaler.scale(buf, this.heatmapIntensityMode, this.heatmapIntensityPercentile)
    const alphaMin = this.heatmapAlphaMin
    const alphaMax = this.heatmapAlphaMax
    const decay = this.heatmapColumnDecay

    // ① 组装网格（VgpuHeatLevel 四元组 [slot, row, bid, ask]，bid/ask 为该列均值）
    const gridMode = this.heatFixedGrid
    const cells: VgpuHeatLevel[] = []
    let maxBid = 0
    let maxAsk = 0
    let heatVisCols: number
    let slotX: (slot: number) => number
    let slotW: number
    if (gridMode) {
      heatVisCols = Math.min(buf.size, HEATMAP_COLUMNS, Math.max(1, Math.floor(plotW / this.barW)))
      const startIdx = buf.size - heatVisCols
      for (let ci = startIdx; ci < buf.size; ci++) {
        const col = buf.at(ci)
        if (!col) continue
        const slot = ci - startIdx
        col.levels.forEach(({ bid, ask }, price) => {
          const row = heatRow(price)
          if (row < 0) return
          const ab = bid / (col.n || 1)
          const aa = ask / (col.n || 1)
          if (ab <= 0 && aa <= 0) return
          cells.push([slot, row, ab, aa])
          if (ab > maxBid) maxBid = ab
          if (aa > maxAsk) maxAsk = aa
        })
      }
      slotX = (s) => s * (plotW / heatVisCols)
      slotW = plotW / heatVisCols
    } else {
      heatVisCols = vis.length
      const tick = this.tick
      for (let i = 0; i < vis.length; i++) {
        const b = vis[i]
        const col = this.heatColumnOf(b.time)
        if (!col || !col.n) continue
        if (!(b.high >= b.low)) continue // 退化/未初始化 bar：不画热力
        const pLo = b.low - tick * 1.5
        const pHi = b.high + tick * 1.5
        col.levels.forEach(({ bid, ask }, price) => {
          if (price < pLo || price > pHi) return
          const row = heatRow(price)
          if (row < 0) return
          const ab = bid / col.n
          const aa = ask / col.n
          if (ab <= 0 && aa <= 0) return
          cells.push([i, row, ab, aa])
          if (ab > maxBid) maxBid = ab
          if (aa > maxAsk) maxAsk = aa
        })
      }
      slotX = (s) => P.xAt(s)
      slotW = this.barW
    }

    // ② GPU 渲染（独立 surface，合成在 footprint 之下）；空格也 render（清透明底，防旧帧残留）
    const heatGpu = this.heatGpu
    let heatGpuDrawn = false
    if (heatGpu && this.heatGpuCanvas && heatVisCols <= HEATMAP_COLUMNS) {
      const gpuW = gridMode ? plotW : heatVisCols * this.barW
      const gpuX = gridMode ? 0 : plotW - gpuW
      const windowKey = `${gridMode}|${heatVisCols}|${this.barW}|${plotW}|${plotH}`
      try {
        if (this.heatWindowKey !== windowKey) {
          this.heatDataVersion += 1
          this.heatWindowKey = windowKey
        }
        const gpuCanvas = this.heatGpuCanvas
        gpuCanvas.width = Math.max(1, Math.round(gpuW * dpr))
        gpuCanvas.height = Math.max(1, Math.round(plotH * dpr))
        heatGpu.resize(gpuW, plotH, dpr)
        heatGpu.render(cells, maxBid, maxAsk, {
          visibleColumns: heatVisCols,
          newestColumn: heatVisCols - 1,
          chartRatio: 1,
          columnDecay: decay,
          alphaMin,
          alphaMax,
          intensityMode: this.heatmapIntensityMode,
          intensityBase: scaleBase,
          palette: this.heatGpuPalette(this.heatScheme()),
          dataVersion: this.heatDataVersion,
          fullUpload: true,
        })
        ctx.drawImage(gpuCanvas, gpuX, 0, gpuW, plotH)
        heatGpuDrawn = true
      } catch {
        heatGpuDrawn = false
      }
    }
    if (!heatGpuDrawn) {
      // ②' Canvas2D 回退：offscreen 光栅缓存（与 GPU 同网格、同归一化、同色系）。
      // 数据或窗口几何变更才重建（heatDataVersion + 几何键门控），帧循环只 drawImage ——
      // 免去逐格 fillRect 的 canvas 状态机开销（原最慢画法）。
      const scaler = this.heatScaler
      const scheme = this.heatScheme()
      const newestIdx = heatVisCols - 1
      const rasterW = heatVisCols * slotW
      // 数据（heatDataVersion）、几何（gridMode/行列/尺寸/dpr）、样式（色系/强度/alpha/衰减，
      // 含 theme up/down 派生色）任一变更 → 重建。样式不进 heatDataVersion（setOptions/setTheme
      // 不 bump），故并入复合键 —— 与 GPU 每帧按当前 options 渲染的语义一致。
      const cacheKey =
        `${this.heatDataVersion}|${gridMode}|${heatVisCols}|${slotW}|${rowH}|${plotW}|${plotH}|${dpr}|` +
        `${this.heatmapColorScheme}|${this.heatmapIntensityMode}|${this.heatmapIntensityPercentile}|` +
        `${alphaMin}|${alphaMax}|${decay}|${scheme.bid}|${scheme.ask}`
      if (this.heatRasterKey !== cacheKey) {
        this.heatRasterKey = cacheKey
        const raster = this.ensureHeatRaster(rasterW, plotH, dpr)
        if (raster) {
          const rctx = raster.ctx
          rctx.clearRect(0, 0, rasterW, plotH)
          for (const [slot, row, bid, ask] of cells) {
            const x = slotX(slot)
            const y = row * rowH
            const decayMul = decay >= 1 ? 1 : Math.pow(decay, newestIdx - slot)
            if (bid > 0) {
              const alpha = intensityToAlpha(scaler.normalize(bid, scaleBase), alphaMin, alphaMax) * decayMul
              if (alpha > 0.004) {
                rctx.globalAlpha = alpha
                rctx.fillStyle = scheme.bid
                rctx.fillRect(x, y, slotW, Math.max(1, rowH - 0.5))
              }
            }
            if (ask > 0) {
              const alpha = intensityToAlpha(scaler.normalize(ask, scaleBase), alphaMin, alphaMax) * decayMul
              if (alpha > 0.004) {
                rctx.globalAlpha = alpha
                rctx.fillStyle = scheme.ask
                rctx.fillRect(x, y, slotW, Math.max(1, rowH - 0.5))
              }
            }
          }
          rctx.globalAlpha = 1
        }
      }
      if (this.heatRasterCanvas) {
        const x0 = gridMode ? 0 : plotW - rasterW
        ctx.drawImage(this.heatRasterCanvas, x0, 0, rasterW, plotH)
      }
    }
  }

  /** 挂单墙标记：accent 色横线段 + 尺寸标签，锚定到墙所在 bar（找不到贴右缘）。
   *  由 draw() 在热力层之后、足迹格之前调用（热力之上、足迹之下）。 */
  private drawWalls(ctx: CanvasRenderingContext2D, P: HeatLayerParams) {
    const { vis, plotW, plotH } = P
    const t = P.t
    const visTimes = new Map<number, number>()
    for (let i = 0; i < vis.length; i++) visTimes.set(vis[i].time, i)
    const y = (price: number) => plotH - ((price - P.lo) / (P.hi - P.lo)) * plotH
    const top = this.walls.slice().sort((a, b) => b[2] - a[2])
    const barW = this.barW
    for (const [ts, price, size] of top) {
      const yy = y(price)
      if (!Number.isFinite(yy) || yy < 0 || yy > plotH) continue
      const barIdx = visTimes.get(ts)
      const cx = barIdx !== undefined ? P.xAt(barIdx) + barW / 2 : plotW - barW / 2
      const span = Math.min(plotW, Math.max(24, barW * 2))
      ctx.strokeStyle = withAlpha(t.accent, 0.85)
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(Math.max(0, cx - span / 2), yy)
      ctx.lineTo(Math.min(plotW, cx + span / 2), yy)
      ctx.stroke()
      ctx.fillStyle = withAlpha(t.accent, 0.9)
      ctx.font = '9px ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.fillText(`墙 ${Math.round(size)}`, Math.min(plotW - 44, cx + span / 2 + 3), yy - 4)
    }
  }

  /* ---------- Phase 4.1 绘图 ---------- */

  /** 手柄命中半径（px）：draw-mode 下点按距锚点 ≤ 此值视为拖手柄 */
  private static HANDLE_HIT_RADIUS = 6

  /**
   * 当前可见窗口的几何（指针事件侧重建，必须与 draw() 的窗口计算保持逐字段一致——
   * 平移/缩放只经 setOptions/手势改 barW 与 offset，此处的 lo/hi/vis 重算结果即 draw() 同款）。
   */
  private currentView(): {
    vis: FootprintBar[]
    lo: number
    hi: number
    plotW: number
    plotH: number
    barW: number
    xAt: (i: number) => number
    y: (price: number) => number
    priceAtPx: (yPx: number) => number
    timeAtPx: (x: number) => number | null
  } | null {
    const canvas = this.canvas
    if (!canvas) return null
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const L = this.layoutOf(w, h)
    const plotW = L.plotW
    const plotH = L.mainH
    const bars = this.bars
    if (!bars.length || plotW < 40 || plotH < 40) return null
    const visCount = Math.min(bars.length, Math.ceil(plotW / this.barW))
    const endIdx = bars.length - this.offset
    const startIdx = Math.max(0, endIdx - visCount)
    const vis = bars.slice(startIdx, endIdx)
    let lo = Infinity
    let hi = -Infinity
    for (const b of vis) {
      if (Number.isFinite(b.low) && b.low < lo) lo = b.low
      if (Number.isFinite(b.high) && b.high > hi) hi = b.high
    }
    if (Number.isFinite(this.last) && this.last > 0) {
      lo = Math.min(lo, this.last)
      hi = Math.max(hi, this.last)
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
    const pad = (hi - lo) * 0.04 || this.tick * 4
    lo -= pad
    hi += pad
    const barW = this.barW
    const y = (price: number) => plotH - ((price - lo) / (hi - lo)) * plotH
    const xAt = (i: number) => plotW - (vis.length - i) * barW
    const priceAtPx = (yPx: number) => hi - (yPx / plotH) * (hi - lo)
    const timeAtPx = (x: number): number | null => {
      if (x < 0 || x > plotW) return null
      const idxF = vis.length - (plotW - x) / barW
      if (idxF < 0) return vis[0]?.time ?? null
      if (idxF > vis.length - 1) return vis[vis.length - 1]?.time ?? null
      const i0 = Math.max(0, Math.floor(idxF))
      const i1 = Math.min(vis.length - 1, Math.ceil(idxF))
      if (i0 === i1) return vis[i0]?.time ?? null
      const t0 = vis[i0].time
      const t1 = vis[i1].time
      return t0 + (t1 - t0) * (idxF - i0)
    }
    return { vis, lo, hi, plotW, plotH, barW, xAt, y, priceAtPx, timeAtPx }
  }

  /** time → x（px）：按可见 bar 的等间距槽位插值（bar 中心代表该 bar 的 time）。 */
  private xForTime(
    time: number,
    v: { vis: FootprintBar[]; xAt: (i: number) => number; barW: number },
  ): number | null {
    const { vis, xAt, barW } = v
    if (vis.length === 0) return null
    if (time <= vis[0].time) return xAt(0) + barW / 2
    if (time >= vis[vis.length - 1].time) return xAt(vis.length - 1) + barW / 2
    let lo = 0
    let hi = vis.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (vis[mid].time <= time) lo = mid
      else hi = mid
    }
    const t0 = vis[lo].time
    const t1 = vis[hi].time
    if (t1 === t0) return xAt(lo) + barW / 2
    const frac = (time - t0) / (t1 - t0)
    return xAt(lo) + barW / 2 + (xAt(hi) - xAt(lo)) * frac
  }

  /** 通知宿主 drawings 变更（画线完成/清除/导入/手柄拖拽提交时触发，用于持久化）。 */
  private notifyDrawingsChange() {
    this.onDrawingsChange?.(this.exportDrawings())
  }

  /** draw-mode 下的 pointerdown：拖手柄 / 续 draft 第二锚点 / 新放置。 */
  private handleDrawModePointerDown(p: { x: number; y: number }, e: PointerEvent) {
    const tool = this.drawMode
    if (!tool) return
    const v = this.currentView()
    if (!v) return
    if (p.x < 0 || p.x > v.plotW || p.y < 0 || p.y > v.plotH) return // 轴区不落锚点
    const mappers: DrawingMappers = {
      xForTime: (t) => this.xForTime(t, v),
      yForPrice: (price) => v.y(price),
    }
    const time = v.timeAtPx(p.x)
    const price = v.priceAtPx(p.y)
    if (time === null || price === null) return

    // 1) 既有锚点手柄：进入拖拽（draw-mode 下也可编辑历史图形）
    const hit = hitTestDrawings(this.drawings, p.x, p.y, mappers, OrderflowChartEngine.HANDLE_HIT_RADIUS)
    if (hit && hit.anchorIndex >= 0) {
      this.dragHandle = { drawingId: hit.drawing.id, anchorIndex: hit.anchorIndex }
      this.dragHandlePointerId = e.pointerId
      this.tryCapture(e)
      return
    }

    const anchor: OfcDrawingAnchor = { time, price }

    // 2) 进行中的 draft：trendline 第二锚点完成；其余类型不应有遗留 draft，直接丢弃
    if (this.draft) {
      if (this.draft.type === 'trendline' && this.draft.anchors.length === 1) {
        const completed: OfcDrawing = { ...this.draft, anchors: [this.draft.anchors[0], anchor] }
        this.drawings.push(completed)
        this.draft = null
        this.draftPreview = null
        this.notifyDrawingsChange()
        this.invalidate()
        return
      }
      this.draft = null
      this.draftPreview = null
      this.invalidate()
      return
    }

    // 3) 新放置：trendline 落首锚点等第二击；其余单击即完成
    const draft: OfcDrawing = {
      id: `ofc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      type: tool,
      anchors: [anchor],
      createdAt: Date.now() / 1000,
    }
    if (tool === 'trendline') {
      this.draft = draft
    } else {
      this.drawings.push(draft)
      this.notifyDrawingsChange()
    }
    this.invalidate()
  }

  /** Esc：先取消未完成 draft，再退出 draw-mode。
   *  1-4（指针悬停在本画布上、无修饰键、焦点不在输入框时）：切换 clusterKind（PRD footprint-panel.md §2.1 快捷键）。 */
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key >= '1' && e.key <= '3' && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!this.hover) return
      const target = e.target as { tagName?: string; isContentEditable?: boolean } | null
      const tag = target?.tagName ?? ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      const kinds: ClusterKind[] = ['bidAsk', 'delta', 'volume'] // TapeDelta 菜单顺序：Bid×Ask / Delta / Volume
      const next = kinds[Number(e.key) - 1]
      if (!next) return
      if (next !== this.clusterKind) {
        this.clusterKind = next
        this.onClusterKindChange?.(next)
        this.invalidate()
      }
      return
    }
    if (e.key !== 'Escape') return
    if (this.draft) {
      this.draft = null
      this.draftPreview = null
      this.invalidate()
      return
    }
    if (this.drawMode) {
      this.cancelDrawing()
    }
  }

  /** draw() 的绘图层 seam：footprint 之上、十字光标之下；含 draft 预览与 draw-mode 手柄。 */
  private renderDrawingsLayer(
    ctx: CanvasRenderingContext2D,
    v: { vis: FootprintBar[]; lo: number; hi: number; plotW: number; plotH: number; xAt: (i: number) => number; y: (price: number) => number; barW: number },
  ) {
    if (!this.drawings.length && !this.draft) return
    const mappers: DrawingMappers = {
      xForTime: (t) => this.xForTime(t, v),
      yForPrice: (price) => v.y(price),
      priceFmt: (p) => fmt(p, this.tick),
    }
    const clip = { x: 0, y: 0, w: v.plotW, h: v.plotH }
    renderDrawingLayer(ctx, this.drawings, mappers, this.theme, this.drawingStyle, clip)
    if (this.draft) {
      const preview = this.draftPreview
        ? { ...this.draft, anchors: [this.draft.anchors[0], this.draftPreview] }
        : this.draft
      renderDrawingLayer(ctx, [preview], mappers, this.theme, { ...this.drawingStyle, lineDash: [4, 4] }, clip)
    }
    if (this.drawMode) {
      renderDrawingHandles(ctx, this.drawings, mappers, this.theme)
    }
  }
}
