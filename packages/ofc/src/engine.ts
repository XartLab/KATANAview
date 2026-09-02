// OrderflowChartEngine —— 自研单 canvas 订单流图；密集足迹格 GPU-first，Canvas2D 负责兼容回退与文字/标注叠加层。
// 层序：订单簿热力背景 → 足迹格(bid|ask / delta 色) → K线描边 → POC/VWAP/现价线 → 大单气泡 → 轴 → 十字光标
// 时间轴 = footprint bar 索引对齐;热力列 = 每 bar 聚合的挂单簿均值(当前 bar 实时累积)。
// 框架无关:宿主喂数据(kd-feed lanes 一类)/主题/尺寸,引擎只管画。

import type { BigPrint, ClusterCell, ClusterKind, ClusterScaling, DepthUpdate, EngineTheme, FootprintBar, NPocStatus, OrderBook, PrintInput, Wall } from './types'
import { groupFootprintLevels, type FootprintView } from './aggregate'
import { computeImbalanceDots, type ImbalanceDot, type ImbalanceMethod } from './imbalance'
import { buildVolumeProfile, type VolumeProfile } from './volume-profile'
import { resolveOptions, type OfcOptions } from './options'
import { FpsEstimator, NOOP_TELEMETRY, readMemoryHint, type RendererDebugStats, type TelemetrySink } from './telemetry'
import { deriveTick, niceSteps } from './scale'
import { FootprintInstancedRenderer, type InstancedFootprintCell } from './footprint-instanced-renderer'
import { HeatmapRingBuffer, IntensityScaler, addLevel, intensityToAlpha, type HeatColumn } from './heatmap-ring-buffer'
import { VgpuHeatmapRenderer, type VgpuHeatLevel, type VgpuHeatmapPalette } from './vgpu-heatmap-renderer'
import { fmt, label, line, line2, pricePill, tooltip, withAlpha } from './paint'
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

// 失衡圆点单 bar 上限：防止密集窗口里圆点盖满足迹格（对齐参考实现的稀疏化策略）
const MAX_IMBALANCE_DOTS_PER_BAR = 4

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
  /** 热图色系（Phase 1.4），默认 OFC_DEFAULT_OPTIONS.heatmapColorScheme */
  heatmapColorScheme: 'rg' | 'by' | 'mono'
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
  private heatmapColorScheme: 'rg' | 'by' | 'mono'
  private heatmapIntensityMode: 'adaptive' | 'max'
  private heatmapIntensityPercentile: number
  private heatmapAlphaMin: number
  private heatmapAlphaMax: number
  private heatmapColumnDecay: number
  private wallsMax: number
  // T1 cluster 模式 / scaling / naked poc
  private clusterKind: ClusterKind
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

  // 默认主题仅为"宿主尚未接线主题 CSS 变量前"的兜底占位——涨跌色恒由消费方
  // 从 --term-up/--term-down 读取后经 setTheme() 覆盖，这里的字面量绝不会是最终呈现色。
  private theme: EngineTheme = {
    up: '#26a69a',
    down: '#ef5350',
    text: '#9598a1',
    grid: '#2a2e39',
    bg: '#0b0e13',
    accent: '#e0b84c',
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
      const next = Math.max(1, Math.round(opts.footprintPriceGrouping))
      if (next !== this.footprintPriceGrouping) {
        this.footprintPriceGrouping = next
        this.groupingCache.clear()
      }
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
    if (opts.heatmapColorScheme === 'rg' || opts.heatmapColorScheme === 'by' || opts.heatmapColorScheme === 'mono') {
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
    if (opts.clusterKind === 'bidAsk' || opts.clusterKind === 'volume' || opts.clusterKind === 'delta' || opts.clusterKind === 'table') {
      this.clusterKind = opts.clusterKind
    }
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

  /** 取某根 bar 的足迹视图：grouping=1 直接返回原始 levels（零拷贝），>1 走聚合缓存。 */
  private footprintViewOf(b: FootprintBar): FootprintView {
    const key = `${this.tick}|${this.footprintPriceGrouping}`
    if (key !== this.groupingKey) {
      this.groupingCache.clear()
      this.groupingKey = key
    }
    let view = this.groupingCache.get(b.time)
    if (!view) {
      view = groupFootprintLevels(b, this.tick, this.footprintPriceGrouping)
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

  private onReset = () => {
    if (this.drawMode) return // Phase 4.1：draw-mode 下双击不复位视图
    this.barW = this.opts.barWidthDefault // 迁移前字面量 22 即 token 出厂默认值,此处行为不变
    this.offset = 0
    this.invalidate()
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
    ctx.fillStyle = t.bg
    ctx.fillRect(0, 0, w, h)
    // objectCount：粗略计数本帧将绘制的主要对象数（bar + 保留气泡），
    // 供 DebugPanel 展示"是否累积泄漏"的真实数字（不是 bars.length 的估算，是实际画的量级）。
    this.objectCount = this.bars.length + this.prints.length

    const AXIS_W = this.opts.axisWidth
    const AXIS_H = this.opts.axisHeight
    const plotW = w - AXIS_W
    const plotH = h - AXIS_H
    const bars = this.bars
    if (!bars.length) {
      ctx.fillStyle = t.text
      ctx.font = '12px ui-monospace, monospace'
      ctx.fillText(this.opts.emptyText, 12, 24)
      return
    }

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
    const y = (price: number) => plotH - ((price - lo) / (hi - lo)) * plotH
    const cellH = Math.max(1, Math.abs(y(lo) - y(lo + this.tick)))
    const xAt = (i: number) => plotW - (vis.length - i) * this.barW

    /* 1) 热力背景（Phase 1.4）——ring 列 → 固定 60 行网格，自适应强度归一化 + 色系 + 列衰减。
          每 bar 模式的热力价格范围钳制到 [low, high]±1.5 tick：挂单簿本身覆盖 mid±30 档，
          不钳制时进行中 bar 会画出满高热力柱（「实时 bar 不满高」不变式）。
          GPU 优先（独立 surface，合成在 footprint 格之下）；失败/不可用回退 Canvas2D。 */
    this.renderHeatLayer(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt })
    // 挂单墙与热力层解耦：不依赖 heat ring 是否有数据（单独喂墙也要能画）
    if (this.walls.length) this.drawWalls(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt })
    /* 2) 足迹格：GPU 可用时将所有单元格作为实例一次提交；Canvas2D 保持可用回退。
          文字和 POC 描边仍在 2D 上绘制，避免为稀疏文字/边框引入额外 GPU passes。 */
    /* 2) 足迹格：GPU 实例渲染 + Canvas2D 回退。T1 ClusterKind 4 种模式 + ClusterScaling 强度缩放 + Naked POC。
          GPU cells 格式（InstancedFootprintCell）不变，clusterKind 通过 cellContent 区分：
          - bidAsk: [bid, ask, 0, 0]  双列 bid|ask
          - volume: [total, 0, 0, 0]  单列总量
          - delta:  [delta, 0, 0, 0]   单列差值
          - table:  [bid, ask, total, delta]  四列混合
          Canvas2D text 仅 bidAsk（bid右/ask左）和 table（四列）两种文本布局；volume/delta 不绘文字。 */
    const showText = this.barW >= this.opts.footprintTextMinBarWidth && cellH >= 9
    const gpu = this.footprintGpu
    const gpuAttempted = gpu?.isReady === true

    // Precompute visible-range max for ClusterScaling（全局最大，用于 visibleRange / hybrid）
    let globalMaxVol = 0
    for (const b of vis) {
      const view = this.footprintViewOf(b)
      if (view.pocVolume > globalMaxVol) globalMaxVol = view.pocVolume
    }

    // Naked POC 状态机：逐 bar 查找该 bar 的 POC 是否被后续 bar 的价格范围覆盖
    // npocMap[barTime] = 'naked' | 'filled'
    const npocMap = new Map<number, NPocStatus>()
    if (this.showNakedPoc) {
      for (let i = 0; i < vis.length - 1; i++) {
        const bar = vis[i]
        const view = this.footprintViewOf(bar)
        if (!view.pocPrice) continue
        let status: NPocStatus = 'naked'
        for (let j = i + 1; j < vis.length; j++) {
          const nextBar = vis[j]
          if (nextBar.low <= view.pocPrice && nextBar.high >= view.pocPrice) {
            status = 'filled'
            break
          }
        }
        npocMap.set(bar.time, status)
      }
    }

    // Build ClusterCell array for both GPU path and Canvas2D path
    const clusterCells: ClusterCell[] = []
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const view = this.footprintViewOf(b)
      const x = xAt(i)

      // Per-bar max for datapoint scaling
      let barMaxVol = 0
      for (const lv of view.levels) {
        const total = lv.askVolume + lv.bidVolume
        if (total > barMaxVol) barMaxVol = total
      }

      for (const lv of view.levels) {
        const bid = lv.bidVolume
        const ask = lv.askVolume
        const d = ask - bid
        const total = bid + ask
        if (!total) continue

        const yy = y(lv.price) - cellH / 2
        const isPocPrice = lv.price === view.pocPrice
        const npoc = npocMap.get(b.time) ?? 'none'

        // ClusterScaling alpha: visibleRange | datapoint | hybrid
        let effectiveQty = total
        if (this.clusterScaling === 'visibleRange') {
          effectiveQty = total
          // globalMaxVol is the denominator — alpha = total / globalMaxVol
        } else if (this.clusterScaling === 'datapoint') {
          effectiveQty = barMaxVol > 0 ? (total / barMaxVol) * (globalMaxVol || 1) : 0
        } else if (typeof this.clusterScaling === 'object' && 'hybrid' in this.clusterScaling) {
          // hybrid: effective = visible_total * (1-weight) + datapoint_total * weight
          // alpha uses effectiveQty which blends both normalizations
          const w = this.clusterScaling.hybrid
          const visibleQty = globalMaxVol > 0 ? total : 0
          const datapointQty = barMaxVol > 0 ? (total / barMaxVol) * (globalMaxVol || 1) : 0
          effectiveQty = visibleQty * (1 - w) + datapointQty * w
        }
        const alpha = globalMaxVol > 0
          ? Math.min(this.opts.heatmapAlphaMax, this.opts.heatmapAlphaMin + (effectiveQty / globalMaxVol) * (this.opts.heatmapAlphaMax - this.opts.heatmapAlphaMin))
          : this.opts.heatmapAlphaMin
        const activity = globalMaxVol > 0 ? Math.min(1, total / (globalMaxVol || 1)) : 0
        const phase = ((Math.abs(lv.price / this.tick) % 1) + 1) % 1

        let cellContent: [number, number, number, number]
        let side: number
        if (this.clusterKind === 'bidAsk') {
          cellContent = [bid, ask, 0, 0]
          side = d >= 0 ? 1 : 0
        } else if (this.clusterKind === 'volume') {
          cellContent = [total, 0, 0, 0]
          side = 1 // volume mode: color by overall bar direction? use delta sign or just up
          // For volume mode: color by delta sign of this level
          side = d >= 0 ? 1 : 0
        } else if (this.clusterKind === 'delta') {
          cellContent = [d, 0, 0, 0]
          side = d >= 0 ? 1 : 0
        } else {
          // table mode
          cellContent = [bid, ask, total, d]
          side = d >= 0 ? 1 : 0
        }

        clusterCells.push({
          x: x + 1,
          y: yy,
          width: this.barW - 2,
          height: Math.max(cellH - 1, 1),
          side,
          alpha,
          activity,
          phase,
          cellContent,
          pocPrice: isPocPrice,
          npocStatus: npoc,
        })
      }
    }

    // GPU path: convert ClusterCell → InstancedFootprintCell (backward-compatible format)
    const gpuCells: InstancedFootprintCell[] | null = gpuAttempted ? [] : null
    for (const cell of clusterCells) {
      if (!gpuCells) continue
      gpuCells.push([
        cell.x,
        cell.y,
        cell.width,
        cell.height,
        cell.side as 0 | 1,
        cell.alpha,
        cell.activity,
        cell.phase,
      ])
    }

    let gpuDrawn = false
    if (gpu && gpuCells) {
      gpuDrawn = gpu.render(gpuCells, w, h, dpr, { up: t.up, down: t.down })
      if (gpuDrawn && gpu.canvas) {
        try {
          ctx.drawImage(gpu.canvas, 0, 0, w, h)
        } catch {
          gpu.detach()
          gpuDrawn = false
        }
      }
    }

    // Canvas2D fallback / overlay: POC outline + naked POC highlight + text
    ctx.font = `${Math.min(10, cellH - 1)}px ui-monospace, monospace`
    ctx.textBaseline = 'middle'
    for (const cell of clusterCells) {
      const x = cell.x - 1 // restore original x (gpuCells shift by +1)
      const yy = cell.y

      if (!gpuDrawn) {
        // Naked POC full-row highlight (behind the cell)
        if (this.showNakedPoc && cell.npocStatus === 'naked') {
          ctx.fillStyle = withAlpha(t.accent, 0.22)
          ctx.fillRect(x, yy, cell.width + 1, cell.height + 1)
        }
        ctx.fillStyle = withAlpha(cell.side === 1 ? t.up : t.down, cell.alpha)
        ctx.fillRect(x, yy, cell.width, cell.height)
      }

      // POC price outline (always, even if GPU drew)
      if (cell.pocPrice) {
        ctx.strokeStyle = t.accent
        ctx.lineWidth = 1
        ctx.strokeRect(x + 0.5, yy - 0.5, cell.width, Math.max(cell.height, 2))
      }

      // Text: only when bar is wide enough AND (bidAsk OR table mode)
      if (showText && (this.clusterKind === 'bidAsk' || this.clusterKind === 'table')) {
        const [bid, ask, total, delta] = cell.cellContent
        if (this.clusterKind === 'bidAsk') {
          // bid right-aligned, ask left-aligned
          ctx.fillStyle = withAlpha(t.down, 0.95)
          ctx.textAlign = 'right'
          ctx.fillText(String(bid), x + cell.width / 2 - 2, yy + cell.height / 2)
          ctx.fillStyle = withAlpha(t.up, 0.95)
          ctx.textAlign = 'left'
          ctx.fillText(String(ask), x + cell.width / 2 + 2, yy + cell.height / 2)
        } else {
          // table: 4 columns — bid | ask | total | delta (condensed)
          const colW = cell.width / 4
          const txtSize = Math.min(8, cell.height - 1)
          ctx.font = `${txtSize}px ui-monospace, monospace`
          ctx.fillStyle = withAlpha(t.down, 0.9)
          ctx.textAlign = 'right'
          ctx.fillText(String(bid), x + colW, yy + cell.height / 2)
          ctx.fillStyle = withAlpha(t.up, 0.9)
          ctx.fillText(String(ask), x + colW * 2, yy + cell.height / 2)
          ctx.fillStyle = withAlpha(t.text, 0.8)
          ctx.fillText(String(total), x + colW * 3, yy + cell.height / 2)
          // delta: sign + color
          ctx.textAlign = 'left'
          ctx.fillStyle = delta >= 0 ? withAlpha(t.up, 0.85) : withAlpha(t.down, 0.85)
          ctx.fillText(delta >= 0 ? `+${delta}` : String(delta), x + colW * 3 + colW * 0.05, yy + cell.height / 2)
          ctx.font = `${Math.min(10, cellH - 1)}px ui-monospace, monospace` // restore
        }
      }
    }
    /* 2.5) 失衡圆点（Phase 1.2）——足迹格之后、K线/气泡之前；按可见窗口每帧计算
          （窗口 ≤ 数百 bar，代价可忽略），单 bar 上限封顶防盖图。圆点落在失衡档单元格
          左上角，叠加档更大更实。 */
    if (this.showImbalance) {
      const dots = computeImbalanceDots(vis, {
        method: this.imbalanceMethod,
        ratio: this.imbalanceRatio,
        stackedMinCount: this.stackedImbalanceMinCount,
        maxAge: this.imbalanceMaxAge,
      })
      if (dots.length) {
        const dotsByBar = new Map<number, ImbalanceDot[]>()
        for (const d of dots) {
          const arr = dotsByBar.get(d.barTime)
          if (arr) arr.push(d)
          else dotsByBar.set(d.barTime, [d])
        }
        for (let i = 0; i < vis.length; i++) {
          const group = dotsByBar.get(vis[i].time)
          if (!group) continue
          const top = group.sort((a, b) => b.ratio - a.ratio).slice(0, MAX_IMBALANCE_DOTS_PER_BAR)
          const x = xAt(i)
          for (const d of top) {
            const r = d.isStacked ? 4 : 2.8
            ctx.beginPath()
            ctx.arc(x + r + 1, y(d.price) - cellH / 2 + r, r, 0, Math.PI * 2)
            ctx.fillStyle = withAlpha(d.side === 'buy' ? t.up : t.down, d.isStacked ? 0.95 : 0.7)
            ctx.fill()
          }
        }
      }
    }

    /* 2.6) VRPOC 量分布侧栏（Phase 1.3）——右侧叠加 pane + POC 虚线跨图。
          profile 在 setBars 时缓存，此处只做可见价格范围内的渲染；量柱宽 ∝ 桶量/最大桶量，
          POC 用强调色、价值区内用主升色、其余淡色（对齐宿主 vrvp-primitive.ts 的配色层次）。 */
    if (this.showVolumeProfile && this.vp && this.vp.bins.length) {
      const { bins, pocPrice, maxVol } = this.vp
      const paneW = this.volumeProfileWidth
      const paneX = plotW - paneW
      // 侧栏背景带（半透明，透出足迹格）
      ctx.fillStyle = withAlpha(t.bg, 0.5)
      ctx.fillRect(paneX, 0, paneW, plotH)
      // bin 像素高：相邻桶心 y 距
      let binPxH = cellH
      if (bins.length >= 2) {
        const y0 = y(bins[0].price)
        const y1 = y(bins[1].price)
        if (Number.isFinite(y0) && Number.isFinite(y1)) binPxH = Math.max(1, Math.abs(y1 - y0))
      }
      for (const bin of bins) {
        const cy = y(bin.price)
        if (!Number.isFinite(cy) || cy < -binPxH || cy > plotH + binPxH) continue
        const barW = Math.round((bin.volume / maxVol) * paneW)
        if (barW < 1) continue
        ctx.fillStyle = bin.isPoc
          ? withAlpha(t.accent, 0.55)
          : bin.isVa
            ? withAlpha(t.up, 0.3)
            : withAlpha(t.text, 0.12)
        ctx.fillRect(plotW - barW, cy - binPxH / 2, barW, Math.max(1, binPxH - 1))
      }
      // POC 虚线跨图
      const pocY = y(pocPrice)
      if (Number.isFinite(pocY)) {
        ctx.strokeStyle = withAlpha(t.accent, 0.45)
        ctx.lineWidth = 1
        ctx.setLineDash([4, 4])
        line(ctx, 0, pocY, plotW, pocY)
        ctx.setLineDash([])
      }
    }

    /* 3) K 线描边（细,让热力/足迹透出来） */
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      const cx = xAt(i) + this.barW / 2
      const up = b.close >= b.open
      ctx.strokeStyle = withAlpha(up ? t.up : t.down, 0.9)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx, y(b.high))
      ctx.lineTo(cx, y(b.low))
      ctx.stroke()
      const bodyTop = y(Math.max(b.open, b.close))
      const bodyBot = y(Math.min(b.open, b.close))
      ctx.strokeRect(cx - this.barW * 0.22, bodyTop, this.barW * 0.44, Math.max(bodyBot - bodyTop, 1))
    }
    /* 4) 大单气泡——每根 bar 只画最大的 bubblesPerBar 笔（issue #8 实例可覆盖，出厂默认取 token），
          否则长时间运行后累积的气泡会盖满足迹格 */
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
        const r = Math.min(16, 3 + Math.sqrt(Math.max(0, p.size - this.bubbleMinSize)) * 0.5)
        ctx.beginPath()
        ctx.arc(xAt(i) + this.barW / 2, y(p.price), r, 0, Math.PI * 2)
        ctx.fillStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.28)
        ctx.fill()
        ctx.strokeStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.8)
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

    /* 6) 轴 */
    ctx.fillStyle = t.bg
    ctx.fillRect(plotW, 0, AXIS_W, h)
    ctx.fillRect(0, plotH, w, AXIS_H)
    ctx.strokeStyle = t.grid
    line(ctx, plotW + 0.5, 0, plotW + 0.5, plotH)
    line(ctx, 0, plotH + 0.5, w, plotH + 0.5)
    ctx.fillStyle = t.text
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    const steps = niceSteps(lo, hi, Math.max(3, Math.floor(plotH / 46)))
    for (const p of steps) {
      const yy = y(p)
      ctx.fillStyle = withAlpha(t.grid, 0.5)
      line2(ctx, 0, yy, plotW, yy, withAlpha(t.grid, 0.35))
      ctx.fillStyle = t.text
      ctx.fillText(fmt(p, this.tick), plotW + 6, yy)
    }
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    const every = Math.max(1, Math.ceil(64 / this.barW))
    for (let i = 0; i < vis.length; i += every) {
      const d = new Date(vis[i].time * 1000)
      const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      ctx.fillText(tl, xAt(i) + this.barW / 2, plotH + 5)
    }

    /* 6.5) 绘图层（Phase 4.1）——footprint/K线/气泡/轴之上、十字光标之下 */
    this.renderDrawingsLayer(ctx, { vis, lo, hi, plotW, plotH, xAt, y, barW: this.barW })

    /* 7) 十字光标 + tooltip */
    if (this.hover && this.hover.x < plotW && this.hover.y < plotH) {
      const { x, y: hy } = this.hover
      ctx.strokeStyle = withAlpha(t.text, 0.55)
      ctx.setLineDash([3, 3])
      line(ctx, x + 0.5, 0, x + 0.5, plotH)
      line(ctx, 0, hy + 0.5, plotW, hy + 0.5)
      ctx.setLineDash([])
      const price = lo + (1 - hy / plotH) * (hi - lo)
      pricePill(ctx, plotW, hy, fmt(price, this.tick), t.text, t.bg)
      const idx = Math.floor(vis.length - (plotW - x) / this.barW)
      const b = vis[idx]
      if (b) {
        const view = this.footprintViewOf(b)
        const snapped = Math.round(price / this.tick) * this.tick
        // 聚合档容差随 grouping 加宽：grouping=1 时仍等于 tick/2（与现状一致）
        const halfSpan = (this.tick * this.footprintPriceGrouping) / 2
        const lv = view.levels.find((l) => Math.abs(l.price - snapped) < halfSpan)
        const col = this.heatColumnOf(b.time)
        const lvHeat = col?.levels.get(snapped)
        const liq = lvHeat && col && col.n ? (lvHeat.bid > lvHeat.ask ? lvHeat.bid : lvHeat.ask) / col.n : 0
        const lines = [
          `O ${fmt(b.open, this.tick)}  H ${fmt(b.high, this.tick)}  L ${fmt(b.low, this.tick)}  C ${fmt(b.close, this.tick)}`,
          `Δ ${b.delta >= 0 ? '+' : ''}${b.delta}  量 ${b.totalVolume}  POC ${fmt(view.pocPrice, this.tick)}`,
          lv ? `${fmt(snapped, this.tick)}  卖${lv.bidVolume} | 买${lv.askVolume}  挂单≈${Math.round(liq)}` : `${fmt(snapped, this.tick)}  挂单≈${Math.round(liq)}`,
        ]
        tooltip(ctx, Math.min(x + 12, plotW - 232), Math.max(8, hy - 54), lines, t)
      }
    }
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

  /** 色系：rg=涨跌双色（bid 主升/ask 主跌），by=蓝/橙，mono=单色密度 */
  private heatScheme(): { bid: string; ask: string } {
    const t = this.theme
    switch (this.heatmapColorScheme) {
      case 'by':
        return { bid: '#22d3ee', ask: '#fb923c' }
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
    const AXIS_W = this.opts.axisWidth
    const AXIS_H = this.opts.axisHeight
    const plotW = w - AXIS_W
    const plotH = h - AXIS_H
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

  /** Esc：先取消未完成 draft，再退出 draw-mode。 */
  private onKeyDown = (e: KeyboardEvent) => {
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
