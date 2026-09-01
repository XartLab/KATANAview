'use client'

import { compute, draw, storage, timer, type Compute, type Draw, type Gpu, type StorageBuffer, type Surface, type Timer, type TimerSpan } from 'vgpu'
import { GpuRasterCompositor } from '@katana/ofc'
import { clearRendererStats, FpsEstimator, readMemoryHint, reportRendererStats } from './perfTelemetry'

const HEATMAP_COLUMNS = 256
const HEATMAP_ROWS = 60
const CELLS_PER_COLUMN = HEATMAP_ROWS
const MAX_CELLS = HEATMAP_COLUMNS * HEATMAP_ROWS

const HEATMAP_SHADER = /* wgsl */ `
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
  bidR: f32,
  bidG: f32,
  bidB: f32,
  askR: f32,
  askG: f32,
  askB: f32,
  bgR: f32,
  bgG: f32,
  bgB: f32,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) bid: f32,
  @location(1) ask: f32,
  @location(2) columnDistance: f32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> levels: array<vec4f>;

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
  let bid = clamp(input.bid / max(bidScale, 0.0001), 0.0, 1.0);
  let ask = clamp(input.ask / max(askScale, 0.0001), 0.0, 1.0);
  let bidIntensity = sqrt(bid);
  let askIntensity = sqrt(ask);
  let intensity = max(bidIntensity, askIntensity);
  let alpha = select(0.0, params.alphaMin + intensity * (params.alphaMax - params.alphaMin), intensity > 0.0);
  let fade = pow(clamp(params.columnDecay, 0.0, 1.0), input.columnDistance);
  let side = select(
    vec3f(params.bidR, params.bidG, params.bidB),
    vec3f(params.askR, params.askG, params.askB),
    askIntensity > bidIntensity,
  );
  let base = vec3f(params.bgR, params.bgG, params.bgB);
  return vec4f(mix(base, side, clamp(alpha * fade, 0.0, 1.0)), 1.0);

}
`

export type VgpuHeatLevel = readonly [column: number, price: number, bid: number, ask: number]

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
  palette: VgpuHeatmapPalette
  /** Incremented only when cell data changes; avoids re-uploading on animation frames. */
  dataVersion: number
  /** Physical storage columns whose rows changed since the previous version. */
  dirtyColumns?: readonly number[]
  fullUpload?: boolean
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
  palette: {
    bid: [0.3, 0.8, 0.5],
    ask: [0.9, 0.2, 0.3],
    bg: [0.025, 0.03, 0.04],
  },
  dataVersion: 0,

}

/**
 * GPU-backed Level 3 renderer. Cell data is retained in a fixed physical
 * ring; only dirty columns are uploaded after the initial frame. The shader
 * maps physical slots to logical screen columns and owns decay, normalization,
 * alpha, and palette selection.
 */
export class VgpuHeatmapRenderer {
  private readonly compositor = new GpuRasterCompositor()
  private gpu: Gpu | null = null
  private target: Surface | null = null
  private pipeline: Draw | null = null
  private computePipeline: Compute | null = null
  private rawLevels: StorageBuffer | null = null
  private levels: StorageBuffer | null = null
  private gpuTimer: Timer | null = null
  private gpuTimerSpan: TimerSpan | null = null
  private unsubscribeGpuTimer: (() => void) | null = null
  private packed = new Float32Array(MAX_CELLS * 4)
  private attachedCanvas: HTMLCanvasElement | null = null
  private uploadedVersion = -1
  private lastCpuTimeMs = 0
  private lastGpuTimeMs: number | null = null
  private lastObjectCount = 0
  private droppedFrames = 0
  private readonly rendererId = `vgpu-heatmap-${Math.random().toString(36).slice(2, 9)}`
  private readonly fpsEstimator = new FpsEstimator()

  async attach(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.target) return true
    if (!('gpu' in navigator)) return false
    try {
      // Timestamp queries are optional: keep rendering on WebGPU-only devices, while
      // requesting the feature up front when the adapter advertises it.
      try {
        this.gpu = await init({ requiredFeatures: ['timestamp-query'] })
      } catch {
        this.gpu = await init()
      }
      this.levels = storage(this.gpu, this.packed.byteLength, 'read')
      this.initializePackedSlots()
      this.pipeline = draw(this.gpu, {
        shader: HEATMAP_SHADER,
        vertices: 6,
        set: {
          params: this.defaultParams(),
          levels: this.levels,
        },
        label: 'KATANAview liquidity heatmap',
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
          // Timestamp queries are optional telemetry; rendering remains available without them.
          this.gpuTimer = null
          this.gpuTimerSpan = null
        }
      }
      this.attachedCanvas = canvas
      this.levels.write(this.packed)
      this.uploadedVersion = 0
      return true
    } catch {
      this.detach()
      return false
    }
  }

  render(
    cells: readonly VgpuHeatLevel[],
    maxBid: number,
    maxAsk: number,
    options: VgpuHeatmapRenderOptions = DEFAULT_RENDER_OPTIONS,
  ): void {
    if (!this.target || !this.pipeline || !this.levels) return
    const start = performance.now()
    this.fpsEstimator.sample()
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
          const start = column * CELLS_PER_COLUMN * 4
          const end = start + CELLS_PER_COLUMN * 4
          for (let offset = start; offset < end; offset += 4) {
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
          const start = column * CELLS_PER_COLUMN * 4
          const end = start + CELLS_PER_COLUMN * 4
          ;(this.levels as StorageBuffer & { write(data: BufferSource, offset?: number): void }).write(
            this.packed.subarray(start, end),
            start * Float32Array.BYTES_PER_ELEMENT,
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
      chartRatio: Math.max(0, Math.min(1, options.chartRatio)),
      alphaMin: options.alphaMin,
      alphaMax: options.alphaMax,
      intensityMode: options.intensityMode === 'max' ? 1 : 0,
      intensityBase: options.intensityBase,
      bidR: options.palette.bid[0],
      bidG: options.palette.bid[1],
      bidB: options.palette.bid[2],
      askR: options.palette.ask[0],
      askG: options.palette.ask[1],
      askB: options.palette.ask[2],
      bgR: options.palette.bg[0],
      bgG: options.palette.bg[1],
      bgB: options.palette.bg[2],
    } })
    frame(this.gpu!, (currentFrame) => {
      currentFrame.pass({ target: this.target!, timer: this.gpuTimerSpan ?? undefined }, (pass) => {
        pass.draw(this.pipeline!, { instances: MAX_CELLS })
      })
    })
    this.lastCpuTimeMs = performance.now() - start
    this.lastObjectCount = cells.length
    this.reportTelemetry()

  }


  render(
    cells: readonly VgpuHeatLevel[],
    maxBid: number,
    maxAsk: number,
    options: VgpuHeatmapRenderOptions = DEFAULT_RENDER_OPTIONS,
  ): void {
    if (!this.target || !this.pipeline || !this.levels || !this.rawLevels || !this.computePipeline) return
    const start = performance.now()
    this.fpsEstimator.sample()
    if (options.dataVersion !== this.uploadedVersion) {
      if (options.fullUpload || !options.dirtyColumns) {
        this.initializePackedSlots()
        const cursor = new Map<number, number>()
        for (const [column, price, bid, ask] of cells) {
          if (column < 0 || column >= HEATMAP_COLUMNS) continue
          const row = cursor.get(column) ?? 0
          if (row >= CELLS_PER_COLUMN) continue
          cursor.set(column, row + 1)
          const offset = (column * CELLS_PER_COLUMN + row) * 4
          this.packed[offset] = column
          this.packed[offset + 1] = price
          this.packed[offset + 2] = bid
          this.packed[offset + 3] = ask
        }
        this.rawLevels.write(this.packed)
      } else {
        const dirty = new Set<number>()
        for (const column of options.dirtyColumns) {
          if (column >= 0 && column < HEATMAP_COLUMNS) dirty.add(column)
        }
        for (const column of dirty) {
          const start = column * CELLS_PER_COLUMN * 4
          const end = start + CELLS_PER_COLUMN * 4
          for (let offset = start; offset < end; offset += 4) {
            this.packed[offset + 1] = 0
            this.packed[offset + 2] = 0
            this.packed[offset + 3] = 0
          }
        }
        const cursor = new Map<number, number>()
        for (const [column, price, bid, ask] of cells) {
          if (!dirty.has(column)) continue
          const row = cursor.get(column) ?? 0
          if (row >= CELLS_PER_COLUMN) continue
          cursor.set(column, row + 1)
          const offset = (column * CELLS_PER_COLUMN + row) * 4
          this.packed[offset + 1] = price
          this.packed[offset + 2] = bid
          this.packed[offset + 3] = ask
        }
        for (const column of dirty) {
          const start = column * CELLS_PER_COLUMN * 4
          const end = start + CELLS_PER_COLUMN * 4
          ;(this.rawLevels as StorageBuffer & { write(data: BufferSource, offset?: number): void }).write(
            this.packed.subarray(start, end),
            start * Float32Array.BYTES_PER_ELEMENT,
          )
        }
      }
      this.uploadedVersion = options.dataVersion
    }

    if (options.dataVersion !== this.computedVersion || options.priceHi !== this.computedPriceHi || options.tick !== this.computedTick) {
      this.computePipeline.set({
        params: {
          priceHi: options.priceHi,
          tick: options.tick,
          rows: HEATMAP_ROWS,
          activeCells: MAX_CELLS,
        },
      })
      this.computePipeline.dispatch(Math.ceil(MAX_CELLS / 64))
      this.computedVersion = options.dataVersion
      this.computedPriceHi = options.priceHi
      this.computedTick = options.tick
    }
    this.syncCanvasSize()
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
      bidR: options.palette.bid[0],
      bidG: options.palette.bid[1],
      bidB: options.palette.bid[2],
      askR: options.palette.ask[0],
      askG: options.palette.ask[1],
      askB: options.palette.ask[2],
      bgR: options.palette.bg[0],
      bgG: options.palette.bg[1],
      bgB: options.palette.bg[2],
    } })

    this.compositor.submit((pass) => {
      pass.draw(this.pipeline!, { instances: MAX_CELLS })
    }, this.gpuTimerSpan)
    this.lastCpuTimeMs = performance.now() - start
    this.lastObjectCount = cells.length
    this.reportTelemetry()

  }
  private syncCanvasSize(): void {
    const canvas = this.attachedCanvas
    if (!canvas || !this.target) return
    const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr))
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr))
    if (this.target.size[0] !== width || this.target.size[1] !== height) {
      this.target.resize([width, height])
    }
  }
  private reportTelemetry(): void {
    reportRendererStats(this.rendererId, 'liquidityheatmap', {
      objectCount: this.lastObjectCount,
      lastDrawMs: this.lastCpuTimeMs,
      cpuTimeMs: this.lastCpuTimeMs,
      gpuTimeMs: this.lastGpuTimeMs,
      droppedFrames: 0,
      memoryHint: readMemoryHint(),
    }, this.fpsEstimator.fps())
  }
  detach(): void {
    this.unsubscribeGpuTimer?.()
    this.unsubscribeGpuTimer = null
    this.gpuTimer?.dispose()
    this.gpuTimer = null
    this.gpuTimerSpan = null
    this.pipeline = null
    this.computePipeline = null
    this.rawLevels = null
    this.levels = null
    this.compositor.detach()
    this.target = null
    this.gpu = null
    this.attachedCanvas = null
    this.uploadedVersion = -1

  }

  get canvas(): HTMLCanvasElement | null {
    return this.attachedCanvas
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
      bidR: 0.3,
      bidG: 0.8,
      bidB: 0.5,
      askR: 0.9,
      askG: 0.2,
      askB: 0.3,
      bgR: 0.025,
      bgG: 0.03,
      bgB: 0.04,
    }
  }
}
