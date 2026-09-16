// vgpu-heatmap-renderer —— GPU-backed 订单簿流动性热图渲染器（Level 3）
//
// 本文件自 lib/vgpu-heatmap-renderer.ts 迁入（包自持通用件）：依赖方向 host → @katana/ofc，
// 引擎侧/面板侧共用。遥测不走宿主 lib/perfTelemetry 模块级函数，改为 TelemetrySink 注入
// （与 OrderflowChartEngine 同款契约）；宿主把 reportRendererStats/clearRendererStats 包成
// adapter 传入即可（见 liquidity-heatmap.tsx）。

import { draw, effect, sampler, storage, target, timer, type Draw, type Effect, type Gpu, type StorageBuffer, type Surface, type Target, type Timer, type TimerSpan } from 'vgpu'
import { GpuRasterCompositor } from './gpu-raster-compositor'
import { GPU_COMPOSITE_SHADER, GPU_GLOW_SHADER } from './gpu-vfx'
import { FpsEstimator, NOOP_TELEMETRY, readMemoryHint, type TelemetrySink } from './telemetry'
import { HEAT_LUT_SIZE, HEAT_LUT_STRIDE, HEAT_LUT_WGSL, flatHeatLutRgb, type HeatLutPair } from './render/heat-lut'

const HEATMAP_COLUMNS = 256
const HEATMAP_ROWS = 60
const CELLS_PER_COLUMN = HEATMAP_ROWS
const MAX_CELLS = HEATMAP_COLUMNS * HEATMAP_ROWS
/** GPU 端 LUT 存储：[0, 256) bid 表、[256, 512) ask 表，每档 vec4f（与 render/heat-lut.ts 的 Float32Array 同布局） */
const LUT_ENTRIES = HEAT_LUT_SIZE * 2

/** 导出供单测核对：着色器原样嵌入 HEAT_LUT_WGSL，取色 = lut[heat_lut_index(intensity) (+256 for ask)] */
export const HEATMAP_SHADER = /* wgsl */ `
struct Params {
  maxBid: f32,
  maxAsk: f32,
  columns: f32,
  rows: f32,
  visibleColumns: f32,
  newestColumn: f32,
  chartRatio: f32,
  columnDecay: f32,
  alphaMin: f32,
  alphaMax: f32,
  intensityMode: f32,
  intensityBase: f32,
  intensityFloor: f32,
  time: f32,
  vfxIntensity: f32,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) bid: f32,
  @location(1) ask: f32,
  @location(2) columnDistance: f32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> levels: array<vec4f>;
@group(0) @binding(2) var<storage, read> lut: array<vec4f>;
${HEAT_LUT_WGSL}
@vertex fn vs_main(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32,
) -> VertexOut {
  let level = levels[instanceIndex];
  let slot = u32(level.x);
  let newest = u32(max(params.newestColumn, 0.0));
  let capacity = u32(params.columns);
  let distance = (newest + capacity - slot) % capacity;
  let visible = distance < u32(params.visibleColumns);
  let logicalColumn = params.visibleColumns - 1.0 - f32(distance);
  let cellMin = vec2f(logicalColumn / max(params.visibleColumns, 1.0) * params.chartRatio, level.y / params.rows);
  let cellMax = cellMin + vec2f(params.chartRatio / max(params.visibleColumns, 1.0), 1.0 / params.rows);
  let corners = array<vec2f, 6>(
    vec2f(cellMin.x, cellMin.y), vec2f(cellMax.x, cellMin.y), vec2f(cellMin.x, cellMax.y),
    vec2f(cellMin.x, cellMax.y), vec2f(cellMax.x, cellMin.y), vec2f(cellMax.x, cellMax.y),
  );
  let uv = corners[vertexIndex];
  var out: VertexOut;
  out.position = select(
    vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0),
    vec4f(-2.0, -2.0, -2.0, 1.0),
    visible,
  );
  out.bid = select(0.0, level.z, visible);
  out.ask = select(0.0, level.w, visible);
  out.columnDistance = f32(distance);
  return out;
}

@fragment fn fs_main(input: VertexOut) -> @location(0) vec4f {
  let bidScale = select(params.intensityBase, params.maxBid, params.intensityMode > 0.5);
  let askScale = select(params.intensityBase, params.maxAsk, params.intensityMode > 0.5);
  let lo = params.intensityFloor;
  // 与 render/heat-lut.ts heatIntensity 同式：(v − floor) / (scale − floor) 钳位后开方（gamma 0.5）
  let bid = clamp((input.bid - lo) / max(bidScale - lo, 0.0001), 0.0, 1.0);
  let ask = clamp((input.ask - lo) / max(askScale - lo, 0.0001), 0.0, 1.0);
  let bidIntensity = sqrt(bid);
  let askIntensity = sqrt(ask);
  let intensity = max(bidIntensity, askIntensity);
  let alpha = select(0.0, params.alphaMin + intensity * (params.alphaMax - params.alphaMin), intensity > 0.0);
  let fade = pow(clamp(params.columnDecay, 0.0, 1.0), input.columnDistance);
  // 取色：主导侧（ask 严格大于 bid 才算 ask，平局归 bid，与 2D 光栅一致）的 LUT 表按强度取档
  let isAsk = askIntensity > bidIntensity;
  let entry = heat_lut_index(intensity) + select(0u, ${HEAT_LUT_SIZE}u, isAsk);
  let side = lut[entry].rgb;
  let pulse = 1.0 + sin(params.time * 2.4 - input.columnDistance * 0.14) * intensity * params.vfxIntensity * 0.08;
  return vec4f(side * pulse, clamp(alpha * fade, 0.0, 1.0));
}
`

export type VgpuHeatLevel = readonly [column: number, row: number, bid: number, ask: number]

export type VgpuHeatmapPalette = {
  bid: readonly [number, number, number]
  ask: readonly [number, number, number]
  bg: readonly [number, number, number]
}

export type VgpuHeatmapRenderOptions = {
  visibleColumns: number
  newestColumn: number
  chartRatio: number
  columnDecay: number
  alphaMin: number
  alphaMax: number
  intensityMode: 'adaptive' | 'max'
  intensityBase: number
  /** 强度区间下限（heatmapRange.min）；缺省 0。value ≤ floor 不画。 */
  intensityFloor?: number
  /** 双色调色板（bid/ask 各一色）——未传 lut 时由此铺成两张常量 LUT；宿主 LHM 面板沿用此接口 */
  palette?: VgpuHeatmapPalette
  /** 与 Canvas2D 光栅共用的 LUT 对（render/heat-lut.ts heatLutPairFor）；传入时优先于 palette。按对象身份判断是否重传。 */
  lut?: HeatLutPair
  /** 时间脉冲 VFX 强度（0 = 关；引擎热力层为与 2D 回退取色一致传 0），缺省 1 */
  vfxIntensity?: number
  /** Incremented only when cell data changes; avoids re-uploading on animation frames. */
  dataVersion: number
  /** Physical storage columns whose rows changed since the previous version. */
  dirtyColumns?: readonly number[]
  fullUpload?: boolean
}

const DEFAULT_PALETTE: VgpuHeatmapPalette = {
  bid: [0.3, 0.8, 0.5],
  ask: [0.9, 0.2, 0.3],
  bg: [0.025, 0.03, 0.04],
}

const DEFAULT_RENDER_OPTIONS: VgpuHeatmapRenderOptions = {
  visibleColumns: HEATMAP_COLUMNS,
  newestColumn: HEATMAP_COLUMNS - 1,
  chartRatio: 1,
  columnDecay: 1,
  alphaMin: 0,
  alphaMax: 1,
  intensityMode: 'adaptive',
  intensityBase: 1,
  palette: DEFAULT_PALETTE,
  dataVersion: 0,
}

/** 双色调色板 → 两张常量 LUT（palette 路径的兼容垫片；key 用于跨帧复用） */
function paletteLutPair(palette: VgpuHeatmapPalette): HeatLutPair {
  return {
    bid: flatHeatLutRgb(palette.bid),
    ask: flatHeatLutRgb(palette.ask),
    key: `palette|${palette.bid.join(',')}|${palette.ask.join(',')}`,
  }
}

/** GPU-backed Level 3 renderer with a shared compositor and transparent VFX passes. */
export class VgpuHeatmapRenderer {
  private readonly compositor = new GpuRasterCompositor()
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private baseTarget: Target | null = null
  private glowTarget: Target | null = null
  private pipeline: Draw | null = null
  private glowEffect: Effect | null = null
  private compositeEffect: Effect | null = null
  private levels: StorageBuffer | null = null
  private lut: StorageBuffer | null = null
  private lutPacked = new Float32Array(LUT_ENTRIES * HEAT_LUT_STRIDE)
  /** 上次上传的 LUT 对（按身份比较；palette 路径按 key 复用同一对象） */
  private uploadedLut: HeatLutPair | null = null
  private paletteLut: HeatLutPair | null = null
  private gpuTimer: Timer | null = null
  private gpuTimerSpan: TimerSpan | null = null
  private unsubscribeGpuTimer: (() => void) | null = null
  private packed = new Float32Array(MAX_CELLS * 4)
  private attachedCanvas: HTMLCanvasElement | null = null
  private uploadedVersion = -1
  private lastCpuTimeMs = 0
  private lastGpuTimeMs: number | null = null
  private lastObjectCount = 0
  private readonly rendererId = `vgpu-heatmap-${Math.random().toString(36).slice(2, 9)}`
  private readonly fpsEstimator = new FpsEstimator()
  private readonly telemetry: TelemetrySink

  /** telemetry 注入：宿主把 lib/perfTelemetry 的 reportRendererStats/clearRendererStats 包成 sink 传入；缺省 no-op。 */
  constructor(telemetry: TelemetrySink = NOOP_TELEMETRY) {
    this.telemetry = telemetry
  }

  async attach(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.target) return true
    if (!('gpu' in navigator)) return false
    try {
      const ready = await this.compositor.attach(canvas, { dpr: [1, 2], label: 'KATANAview liquidity heatmap' })
      if (!ready || !this.compositor.device || !this.compositor.renderTarget) {
        this.compositor.detach()
        return false
      }
      this.gpu = this.compositor.device
      this.target = this.compositor.renderTarget
      this.attachedCanvas = canvas
      this.baseTarget = target(this.gpu, { size: [1, 1], format: 'rgba8unorm', clearColor: [0, 0, 0, 0], label: 'KATANAview heatmap base' })
      this.glowTarget = target(this.gpu, { size: [1, 1], format: 'rgba8unorm', clearColor: [0, 0, 0, 0], label: 'KATANAview heatmap glow' })
      this.levels = storage(this.gpu, this.packed.byteLength, 'read')
      this.lut = storage(this.gpu, this.lutPacked.byteLength, 'read')
      this.initializePackedSlots()
      this.uploadLut(this.resolveLut(DEFAULT_RENDER_OPTIONS))
      this.pipeline = draw(this.gpu, {
        shader: HEATMAP_SHADER,
        vertices: 6,
        set: { params: this.defaultParams(), levels: this.levels, lut: this.lut },
        label: 'KATANAview liquidity heatmap',
      })
      const linearSampler = sampler(this.gpu, { minFilter: 'linear', magFilter: 'linear' })
      this.glowEffect = effect(this.gpu, GPU_GLOW_SHADER, {
        set: { source: this.baseTarget, sourceSampler: linearSampler },
        label: 'KATANAview heatmap glow',
      })
      this.compositeEffect = effect(this.gpu, GPU_COMPOSITE_SHADER, {
        set: { base: this.baseTarget, glow: this.glowTarget, baseSampler: linearSampler, glowSampler: linearSampler },
        label: 'KATANAview heatmap composite',
      })
      if (this.gpu.device.features.has('timestamp-query')) {
        try {
          this.gpuTimer = timer(this.gpu)
          this.gpuTimerSpan = this.gpuTimer.span('heatmap')
          this.unsubscribeGpuTimer = this.gpuTimer.onResults((spans) => {
            const gpuTimeMs = spans.heatmap
            if (typeof gpuTimeMs === 'number' && Number.isFinite(gpuTimeMs)) {
              this.lastGpuTimeMs = gpuTimeMs
              this.reportTelemetry()
            }
          })
        } catch {
          this.gpuTimer = null
          this.gpuTimerSpan = null
        }
      }
      this.levels.write(this.packed)
      this.uploadedVersion = 0
      return true
    } catch {
      this.detach()
      return false
    }
  }

  resize(width: number, height: number, dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1): void {
    if (!this.target) return
    const physicalWidth = Math.max(1, Math.round(width * dpr))
    const physicalHeight = Math.max(1, Math.round(height * dpr))
    for (const renderTarget of [this.target, this.baseTarget, this.glowTarget]) {
      if (renderTarget && (renderTarget.size[0] !== physicalWidth || renderTarget.size[1] !== physicalHeight)) {
        renderTarget.resize([physicalWidth, physicalHeight])
      }
    }
  }

  render(
    cells: readonly VgpuHeatLevel[],
    maxBid: number,
    maxAsk: number,
    options: VgpuHeatmapRenderOptions = DEFAULT_RENDER_OPTIONS,
  ): void {
    if (!this.target || !this.pipeline || !this.levels || !this.lut || !this.baseTarget || !this.glowTarget || !this.glowEffect || !this.compositeEffect) return
    const start = performance.now()
    this.fpsEstimator.sample()
    const lutPair = this.resolveLut(options)
    if (lutPair !== this.uploadedLut) this.uploadLut(lutPair)
    if (options.dataVersion !== this.uploadedVersion) {
      if (options.fullUpload || !options.dirtyColumns) {
        this.initializePackedSlots()
        for (const [column, row, bid, ask] of cells) {
          if (column < 0 || column >= HEATMAP_COLUMNS || row < 0 || row >= HEATMAP_ROWS) continue
          const offset = (column * CELLS_PER_COLUMN + row) * 4
          this.packed[offset + 2] = bid
          this.packed[offset + 3] = ask
        }
        this.levels.write(this.packed)
      } else {
        const dirty = new Set<number>()
        for (const column of options.dirtyColumns) {
          if (column >= 0 && column < HEATMAP_COLUMNS) dirty.add(column)
        }
        for (const column of dirty) {
          const startOffset = column * CELLS_PER_COLUMN * 4
          const endOffset = startOffset + CELLS_PER_COLUMN * 4
          for (let offset = startOffset; offset < endOffset; offset += 4) {
            this.packed[offset + 2] = 0
            this.packed[offset + 3] = 0
          }
        }
        for (const [column, row, bid, ask] of cells) {
          if (!dirty.has(column) || row < 0 || row >= HEATMAP_ROWS) continue
          const offset = (column * CELLS_PER_COLUMN + row) * 4
          this.packed[offset + 2] = bid
          this.packed[offset + 3] = ask
        }
        for (const column of dirty) {
          const startOffset = column * CELLS_PER_COLUMN * 4
          const endOffset = startOffset + CELLS_PER_COLUMN * 4
          ;(this.levels as StorageBuffer & { write(data: BufferSource, offset?: number): void }).write(
            this.packed.subarray(startOffset, endOffset),
            startOffset * Float32Array.BYTES_PER_ELEMENT,
          )
        }
      }
      this.uploadedVersion = options.dataVersion
    }

    this.pipeline.set({ params: {
      maxBid,
      maxAsk,
      columns: HEATMAP_COLUMNS,
      rows: HEATMAP_ROWS,
      visibleColumns: Math.max(1, Math.min(HEATMAP_COLUMNS, options.visibleColumns)),
      newestColumn: Math.max(0, Math.min(HEATMAP_COLUMNS - 1, options.newestColumn)),
      chartRatio: Math.max(0, Math.min(1, options.chartRatio)),
      columnDecay: Math.max(0, Math.min(1, options.columnDecay)),
      alphaMin: options.alphaMin,
      alphaMax: options.alphaMax,
      intensityMode: options.intensityMode === 'max' ? 1 : 0,
      intensityBase: options.intensityBase,
      intensityFloor: Math.max(0, options.intensityFloor ?? 0),
      time: performance.now() / 1000,
      vfxIntensity: Math.max(0, options.vfxIntensity ?? 1),
    } })
    this.compositor.submitFrame((currentFrame) => {
      currentFrame.pass({ target: this.baseTarget!, clear: [0, 0, 0, 0], timer: this.gpuTimerSpan ?? undefined }, (pass) => {
        pass.draw(this.pipeline!, { instances: MAX_CELLS })
      })
      currentFrame.pass({ target: this.glowTarget!, clear: [0, 0, 0, 0] }, this.glowEffect!)
      currentFrame.pass({ target: this.target!, clear: [0, 0, 0, 0] }, this.compositeEffect!)
    })
    this.lastCpuTimeMs = performance.now() - start
    this.lastObjectCount = cells.length
    this.reportTelemetry()
  }

  detach(): void {
    this.unsubscribeGpuTimer?.()
    this.unsubscribeGpuTimer = null
    this.gpuTimer?.dispose()
    this.gpuTimer = null
    this.gpuTimerSpan = null
    this.pipeline = null
    this.levels = null
    this.lut = null
    this.uploadedLut = null
    this.baseTarget = null
    this.glowTarget = null
    this.glowEffect = null
    this.compositeEffect = null
    this.compositor.detach()
    this.target = null
    this.gpu = null
    this.attachedCanvas = null
    this.uploadedVersion = -1
    this.lastGpuTimeMs = null
    this.telemetry.clear(this.rendererId)
  }

  get canvas(): HTMLCanvasElement | null {
    return this.attachedCanvas
  }

  /** options.lut 优先；否则由 palette 铺常量 LUT（按 key 复用，避免每帧重建/重传） */
  private resolveLut(options: VgpuHeatmapRenderOptions): HeatLutPair {
    if (options.lut) return options.lut
    const palette = options.palette ?? DEFAULT_PALETTE
    const key = `palette|${palette.bid.join(',')}|${palette.ask.join(',')}`
    if (!this.paletteLut || this.paletteLut.key !== key) this.paletteLut = paletteLutPair(palette)
    return this.paletteLut
  }

  private uploadLut(pair: HeatLutPair): void {
    if (!this.lut) return
    const half = HEAT_LUT_SIZE * HEAT_LUT_STRIDE
    this.lutPacked.set(pair.bid.subarray(0, half), 0)
    this.lutPacked.set(pair.ask.subarray(0, half), half)
    this.lut.write(this.lutPacked)
    this.uploadedLut = pair
  }

  private initializePackedSlots(): void {
    this.packed.fill(0)
    for (let slot = 0; slot < HEATMAP_COLUMNS; slot += 1) {
      for (let row = 0; row < HEATMAP_ROWS; row += 1) {
        const offset = (slot * CELLS_PER_COLUMN + row) * 4
        this.packed[offset] = slot
        this.packed[offset + 1] = row
      }
    }
  }

  private reportTelemetry(): void {
    this.telemetry.report(this.rendererId, 'liquidityheatmap', {
      objectCount: this.lastObjectCount,
      lastDrawMs: this.lastCpuTimeMs,
      cpuTimeMs: this.lastCpuTimeMs,
      gpuTimeMs: this.lastGpuTimeMs,
      droppedFrames: 0,
      memoryHint: readMemoryHint(),
    }, this.fpsEstimator.fps())
  }

  private defaultParams() {
    return {
      maxBid: 1,
      maxAsk: 1,
      columns: HEATMAP_COLUMNS,
      rows: HEATMAP_ROWS,
      visibleColumns: 1,
      newestColumn: 0,
      chartRatio: 1,
      columnDecay: 1,
      alphaMin: 0,
      alphaMax: 1,
      intensityMode: 0,
      intensityBase: 1,
      intensityFloor: 0,
      time: 0,
      vfxIntensity: 1,
    }
  }
}
