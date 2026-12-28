// SPDX-License-Identifier: AGPL-3.0-only
// Native WebGPU Compute orchestrator for KATANAview chart workloads with deterministic CPU fallback.
// Self-contained structural WebGPU types avoid requiring ambient @webgpu/types globals in tsc.

import { HEAT_ROWS, HEAT_TILE_COLUMNS, HEAT_UNWRITTEN } from '../model/heat-grid'
import {
  CLUSTER_SCAN_WGSL,
  FOOTPRINT_CULL_WGSL,
  HEATMAP_NORMALIZE_WGSL,
} from './shaders/wgsl-sources'

export const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  MAP_WRITE: 0x0002,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  INDIRECT: 0x0100,
  QUERY_RESOLVE: 0x0200,
} as const

export const GPU_MAP_MODE = {
  READ: 0x0001,
  WRITE: 0x0002,
} as const

export const HEATMAP_PARAMS_BYTES = 32
export const CLUSTER_SCAN_PARAMS_BYTES = 48
export const FOOTPRINT_CULL_PARAMS_BYTES = 48
export const FOOTPRINT_CELL_BYTES = 32
/** Matches footprint-layer.ts 4x vec4 (16-float) packed GPU instance layout without creating a runtime module cycle. */
const INSTANCE_FLOATS = 16
export const NORMALIZED_CELL_FLOATS = 4
export const DRAW_INDIRECT_BYTES = 20
/** Guaranteed WebGPU minimum for maxComputeWorkgroupsPerDimension (Chart ADR 0017). */
export const MAX_WORKGROUPS_PER_DIM = 65_535
const LOG_LINEAR_CROSSOVER = 1e-3

/** Splits a 1D element count into (x, y) workgroups obeying WebGPU's 65,535 per-dimension cap. */
export function compute2dDispatch(elementCount: number, workgroupSize = 64): readonly [number, number] {
  if (elementCount <= 0) return [0, 0]
  const totalWorkgroups = Math.ceil(elementCount / workgroupSize)
  if (totalWorkgroups <= MAX_WORKGROUPS_PER_DIM) return [totalWorkgroups, 1]
  const y = Math.ceil(totalWorkgroups / MAX_WORKGROUPS_PER_DIM)
  return [MAX_WORKGROUPS_PER_DIM, y]
}

export const CLUSTER_ZONE_BIT = {
  BODY: 1 << 0,
  UPPER_WICK: 1 << 1,
  LOWER_WICK: 1 << 2,
  DIAGONAL_BUY_IMBALANCE: 1 << 3,
  DIAGONAL_SELL_IMBALANCE: 1 << 4,
} as const

export interface WebGpuBufferLike {
  readonly size: number
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>
  getMappedRange(offset?: number, size?: number): ArrayBuffer
  unmap(): void
  destroy(): void
}

export interface WebGpuShaderModuleLike {
  readonly label?: string
}

export interface WebGpuBindGroupLayoutLike {
  readonly label?: string
}

export interface WebGpuComputePipelineLike {
  getBindGroupLayout(index: number): WebGpuBindGroupLayoutLike
}

export interface WebGpuBindGroupLike {
  readonly label?: string
}

export interface WebGpuComputePassEncoderLike {
  setPipeline(pipeline: WebGpuComputePipelineLike): void
  setBindGroup(index: number, bindGroup: WebGpuBindGroupLike): void
  dispatchWorkgroups(workgroupCountX: number, workgroupCountY?: number, workgroupCountZ?: number): void
  end(): void
}

export interface WebGpuCommandEncoderLike {
  beginComputePass(descriptor?: { readonly label?: string }): WebGpuComputePassEncoderLike
  copyBufferToBuffer(
    source: WebGpuBufferLike,
    sourceOffset: number,
    destination: WebGpuBufferLike,
    destinationOffset: number,
    size: number,
  ): void
  finish(): unknown
}

export interface WebGpuQueueLike {
  writeBuffer(
    buffer: WebGpuBufferLike,
    bufferOffset: number,
    data: ArrayBuffer | ArrayBufferView,
    dataOffset?: number,
    size?: number,
  ): void
  submit(commandBuffers: readonly unknown[]): void
}

export interface WebGpuDeviceLostInfoLike {
  readonly reason?: string
  readonly message?: string
}

export interface WebGpuDeviceLike {
  readonly queue: WebGpuQueueLike
  readonly lost?: Promise<WebGpuDeviceLostInfoLike>
  createShaderModule(descriptor: { readonly code: string; readonly label?: string }): WebGpuShaderModuleLike
  createComputePipeline(descriptor: {
    readonly layout: 'auto'
    readonly compute: { readonly module: WebGpuShaderModuleLike; readonly entryPoint: string }
    readonly label?: string
  }): WebGpuComputePipelineLike
  createBuffer(descriptor: {
    readonly size: number
    readonly usage: number
    readonly mappedAtCreation?: boolean
    readonly label?: string
  }): WebGpuBufferLike
  createBindGroup(descriptor: {
    readonly layout: WebGpuBindGroupLayoutLike
    readonly entries: readonly {
      readonly binding: number
      readonly resource: { readonly buffer: WebGpuBufferLike }
    }[]
    readonly label?: string
  }): WebGpuBindGroupLike
  createCommandEncoder(descriptor?: { readonly label?: string }): WebGpuCommandEncoderLike
  destroy?(): void
}

export interface WebGpuAdapterLike {
  requestDevice(descriptor?: { readonly label?: string }): Promise<WebGpuDeviceLike | null>
}

export interface WebGpuNavigatorLike {
  requestAdapter(options?: { readonly powerPreference?: 'high-performance' | 'low-power' }): Promise<WebGpuAdapterLike | null>
}

export type ComputeBackendKind = 'webgpu' | 'cpu'

export interface ComputeEngineOptions {
  /** Provide an already-initialized WebGPU device (useful for shared devices or unit test mocks). */
  readonly device?: WebGpuDeviceLike
  /** Preferred adapter power profile when requesting a new device from navigator.gpu. */
  readonly powerPreference?: 'high-performance' | 'low-power'
  /** If true, reject instead of falling back to CPU when WebGPU is unavailable. */
  readonly requireWebGpu?: boolean
}

export interface HeatmapNormalizeParams {
  readonly width?: number
  readonly height?: number
  readonly minAmount: number
  readonly maxAmount: number
  readonly gamma?: number
  readonly useLog?: boolean
  readonly heightScale?: number
  readonly unwrittenSentinel?: number
}

export interface FootprintCellInput {
  readonly barIndex: number
  readonly priceTick: number
  readonly buyVol: number
  readonly sellVol: number
  readonly totalVol: number
  readonly delta: number
  readonly trades: number
  readonly zoneMask: number
}

export interface ClusterScanParams {
  readonly cellCount: number
  readonly maxMatches: number
  readonly minVolume?: number
  readonly maxVolume?: number
  readonly minAbsDelta?: number
  readonly deltaSign?: -1 | 0 | 1
  readonly minImbalancePct?: number
  readonly minTrades?: number
  readonly requiredZoneMask?: number
}

export interface ClusterScanResult {
  readonly matchIndices: Uint32Array
  readonly totalMatches: number
  readonly overflowCount: number
  readonly backend: ComputeBackendKind
}

export interface FootprintCullParams {
  readonly instanceCount: number
  readonly maxVisible: number
  readonly minBar: number
  readonly maxBar: number
  readonly minPriceRel: number
  readonly maxPriceRel: number
  readonly minAlpha?: number
  readonly minRatio?: number
}

export interface FootprintCullResult {
  readonly visibleInstances: Float32Array
  readonly visibleCount: number
  readonly backend: ComputeBackendKind
}

export interface IndirectCullDispatch {
  readonly srcBuffer: WebGpuBufferLike
  readonly dstBuffer: WebGpuBufferLike
  readonly indirectBuffer: WebGpuBufferLike
  readonly params: FootprintCullParams
}

interface NavigatorWithGpu extends Navigator {
  readonly gpu?: WebGpuNavigatorLike
}

function getNavigatorGpu(): WebGpuNavigatorLike | null {
  if (typeof navigator === 'undefined' || navigator === null) {
    return null
  }
  const maybe = (navigator as NavigatorWithGpu).gpu
  if (!maybe || typeof maybe.requestAdapter !== 'function') {
    return null
  }
  return maybe
}

/** Returns true when the runtime exposes a WebGPU navigator.gpu entrypoint. */
export function isWebGpuAvailable(): boolean {
  return getNavigatorGpu() !== null
}

/** Packs HeatmapParams into a 32-byte (16-byte aligned) little-endian uniform buffer. */
export function packHeatmapParams(params: HeatmapNormalizeParams): ArrayBuffer {
  const buf = new ArrayBuffer(HEATMAP_PARAMS_BYTES)
  const view = new DataView(buf)
  const width = params.width ?? HEAT_TILE_COLUMNS
  const height = params.height ?? HEAT_ROWS
  const gamma = params.gamma ?? 1.0
  const useLog = params.useLog ? 1 : 0
  const heightScale = params.heightScale ?? 1.0
  const unwritten = params.unwrittenSentinel ?? HEAT_UNWRITTEN

  view.setUint32(0, width >>> 0, true)
  view.setUint32(4, height >>> 0, true)
  view.setFloat32(8, params.minAmount, true)
  view.setFloat32(12, params.maxAmount, true)
  view.setFloat32(16, gamma, true)
  view.setUint32(20, useLog >>> 0, true)
  view.setFloat32(24, heightScale, true)
  view.setFloat32(28, unwritten, true)
  return buf
}

/** Packs ClusterScanParams into a 48-byte (16-byte aligned) little-endian uniform buffer. */
export function packClusterScanParams(params: ClusterScanParams): ArrayBuffer {
  const buf = new ArrayBuffer(CLUSTER_SCAN_PARAMS_BYTES)
  const view = new DataView(buf)
  view.setUint32(0, params.cellCount >>> 0, true)
  view.setUint32(4, params.maxMatches >>> 0, true)
  view.setFloat32(8, params.minVolume ?? 0, true)
  view.setFloat32(12, params.maxVolume ?? 0, true)
  view.setFloat32(16, params.minAbsDelta ?? 0, true)
  view.setInt32(20, params.deltaSign ?? 0, true)
  view.setFloat32(24, params.minImbalancePct ?? 0, true)
  view.setUint32(28, (params.minTrades ?? 0) >>> 0, true)
  view.setUint32(32, (params.requiredZoneMask ?? 0) >>> 0, true)
  view.setUint32(36, 0, true)
  view.setUint32(40, 0, true)
  view.setUint32(44, 0, true)
  return buf
}

/** Packs FootprintCullParams into a 48-byte (16-byte aligned) little-endian uniform buffer. */
export function packFootprintCullParams(params: FootprintCullParams): ArrayBuffer {
  const buf = new ArrayBuffer(FOOTPRINT_CULL_PARAMS_BYTES)
  const view = new DataView(buf)
  view.setUint32(0, params.instanceCount >>> 0, true)
  view.setUint32(4, params.maxVisible >>> 0, true)
  view.setFloat32(8, params.minBar, true)
  view.setFloat32(12, params.maxBar, true)
  view.setFloat32(16, params.minPriceRel, true)
  view.setFloat32(20, params.maxPriceRel, true)
  view.setFloat32(24, params.minAlpha ?? 0, true)
  view.setFloat32(28, params.minRatio ?? 0, true)
  view.setUint32(32, 0, true)
  view.setUint32(36, 0, true)
  view.setUint32(40, 0, true)
  view.setUint32(44, 0, true)
  return buf
}

/** Packs structured FootprintCellInput rows into the 32-byte binary layout expected by cluster_scan.wgsl. */
export function packFootprintCells(cells: readonly FootprintCellInput[]): ArrayBuffer {
  const buf = new ArrayBuffer(cells.length * FOOTPRINT_CELL_BYTES)
  const view = new DataView(buf)
  for (let i = 0; i < cells.length; i += 1) {
    const c = cells[i]
    const off = i * FOOTPRINT_CELL_BYTES
    view.setUint32(off + 0, c.barIndex >>> 0, true)
    view.setInt32(off + 4, c.priceTick | 0, true)
    view.setFloat32(off + 8, c.buyVol, true)
    view.setFloat32(off + 12, c.sellVol, true)
    view.setFloat32(off + 16, c.totalVol, true)
    view.setFloat32(off + 20, c.delta, true)
    view.setUint32(off + 24, c.trades >>> 0, true)
    view.setUint32(off + 28, c.zoneMask >>> 0, true)
  }
  return buf
}

function normalizeAmountCpu(
  value: number,
  minAmount: number,
  maxAmount: number,
  gamma: number,
  useLog: boolean,
  unwritten: number,
): number {
  if (!(value > unwritten + 0.5)) {
    return -1.0
  }
  const span = maxAmount - minAmount
  if (!(value >= minAmount) || !(span > 1e-9)) {
    return 0.0
  }
  const delta = Math.max(value - minAmount, 0.0)
  let t: number
  if (useLog) {
    if (span < LOG_LINEAR_CROSSOVER) {
      t = Math.min(1.0, Math.max(0.0, delta / span))
    } else {
      const denom = Math.log(1.0 + span)
      t = Math.min(1.0, Math.max(0.0, Math.log(1.0 + delta) / denom))
    }
  } else {
    t = Math.min(1.0, Math.max(0.0, delta / span))
  }
  return Math.pow(t, Math.max(gamma, 1e-4))
}

/** Deterministic CPU fallback matching heatmap_normalize.wgsl. */
export function normalizeHeatmapTileCpu(
  rawTile: Float32Array,
  params: HeatmapNormalizeParams,
): Float32Array {
  const width = params.width ?? HEAT_TILE_COLUMNS
  const height = params.height ?? HEAT_ROWS
  const gamma = params.gamma ?? 1.0
  const useLog = Boolean(params.useLog)
  const heightScale = params.heightScale ?? 1.0
  const unwritten = params.unwrittenSentinel ?? HEAT_UNWRITTEN
  const out = new Float32Array(width * height * NORMALIZED_CELL_FLOATS)

  const sampleNeighbor = (
    inBounds: boolean,
    x: number,
    y: number,
    fallbackH: number,
  ): readonly [number, number] => {
    if (!inBounds) return [fallbackH, 0.0]
    const t = normalizeAmountCpu(rawTile[y * width + x], params.minAmount, params.maxAmount, gamma, useLog, unwritten)
    return t < 0 ? [fallbackH, 0.0] : [t * t * heightScale, 1.0]
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x
      const off = idx * NORMALIZED_CELL_FLOATS
      const t = normalizeAmountCpu(rawTile[idx], params.minAmount, params.maxAmount, gamma, useLog, unwritten)
      if (t < 0) {
        out[off + 0] = -1.0
        out[off + 1] = 0.0
        out[off + 2] = 0.0
        out[off + 3] = 0.0
        continue
      }
      const h = t * t * heightScale
      const [hL, stepL] = sampleNeighbor(x > 0, x - 1, y, h)
      const [hR, stepR] = sampleNeighbor(x + 1 < width, x + 1, y, h)
      const [hD, stepD] = sampleNeighbor(y > 0, x, y - 1, h)
      const [hU, stepU] = sampleNeighbor(y + 1 < height, x, y + 1, h)
      const dxStep = stepL + stepR
      const dzStep = stepD + stepU
      const dhdx = dxStep > 0 ? (hR - hL) / dxStep : 0.0
      const dhdz = dzStep > 0 ? (hU - hD) / dzStep : 0.0
      const nx = -dhdx
      const ny = 1.0
      const nz = -dhdz
      const invLen = 1.0 / Math.hypot(nx, ny, nz)
      out[off + 0] = t
      out[off + 1] = h
      out[off + 2] = nx * invLen
      out[off + 3] = nz * invLen
    }
  }
  return out
}

/** Deterministic CPU fallback matching cluster_scan.wgsl. */
export function scanClustersCpu(cellsBuffer: ArrayBuffer, params: ClusterScanParams): ClusterScanResult {
  const view = new DataView(cellsBuffer)
  const count = Math.min(params.cellCount, Math.floor(cellsBuffer.byteLength / FOOTPRINT_CELL_BYTES))
  const minVolume = params.minVolume ?? 0
  const maxVolume = params.maxVolume ?? 0
  const minAbsDelta = params.minAbsDelta ?? 0
  const deltaSign = params.deltaSign ?? 0
  const minImbalancePct = params.minImbalancePct ?? 0
  const minTrades = params.minTrades ?? 0
  const requiredZoneMask = params.requiredZoneMask ?? 0

  const indices = new Uint32Array(params.maxMatches)
  let totalMatches = 0
  let overflowCount = 0

  for (let i = 0; i < count; i += 1) {
    const off = i * FOOTPRINT_CELL_BYTES
    const buyVol = view.getFloat32(off + 8, true)
    const sellVol = view.getFloat32(off + 12, true)
    const totalVol = view.getFloat32(off + 16, true)
    const delta = view.getFloat32(off + 20, true)
    const trades = view.getUint32(off + 24, true)
    const zoneMask = view.getUint32(off + 28, true)

    if (!(totalVol === totalVol && delta === delta && buyVol === buyVol && sellVol === sellVol)) continue
    if (minVolume > 0 && !(totalVol >= minVolume)) continue
    if (maxVolume > 0 && !(totalVol <= maxVolume)) continue
    if (minAbsDelta > 0 && !(Math.abs(delta) >= minAbsDelta)) continue
    if (deltaSign > 0 && !(delta > 0)) continue
    if (deltaSign < 0 && !(delta < 0)) continue
    if (minTrades > 0 && trades < minTrades) continue
    if (requiredZoneMask !== 0 && (zoneMask & requiredZoneMask) === 0) continue

    if (minImbalancePct > 0) {
      const buy = Math.max(buyVol, 0)
      const sell = Math.max(sellVol, 0)
      const hi = Math.max(buy, sell)
      const lo = Math.min(buy, sell)
      let ratioPct = 0
      if (hi > 1e-9) {
        ratioPct = lo > 1e-9 ? (hi / lo) * 100.0 : 1e9
      }
      if (!(ratioPct >= minImbalancePct)) continue
    }

    if (totalMatches < params.maxMatches) {
      indices[totalMatches] = i
    } else {
      overflowCount += 1
    }
    totalMatches += 1
  }

  return {
    matchIndices: indices.slice(0, Math.min(totalMatches, params.maxMatches)),
    totalMatches,
    overflowCount,
    backend: 'cpu',
  }
}

/** Deterministic CPU fallback matching footprint_cull.wgsl. */
export function cullFootprintInstancesCpu(
  srcInstances: Float32Array,
  params: FootprintCullParams,
): FootprintCullResult {
  const count = Math.min(params.instanceCount, Math.floor(srcInstances.length / INSTANCE_FLOATS))
  const minAlpha = params.minAlpha ?? 0
  const minRatio = params.minRatio ?? 0
  const out = new Float32Array(params.maxVisible * INSTANCE_FLOATS)
  let visibleCount = 0

  for (let i = 0; i < count; i += 1) {
    if (visibleCount >= params.maxVisible) break
    const srcOff = i * INSTANCE_FLOATS
    const barIdx = srcInstances[srcOff + 0]
    const hiRel = srcInstances[srcOff + 1]
    const loRel = srcInstances[srcOff + 2]
    const ratio = srcInstances[srcOff + 6]
    const alpha = srcInstances[srcOff + 11]

    if (!(hiRel === hiRel && loRel === loRel)) continue
    const cellLo = Math.min(hiRel, loRel)
    const cellHi = Math.max(hiRel, loRel)

    if (!(barIdx >= params.minBar && barIdx <= params.maxBar)) continue
    if (!(cellHi >= params.minPriceRel && cellLo <= params.maxPriceRel)) continue
    if (!(alpha > minAlpha && ratio >= minRatio)) continue

    out.set(srcInstances.subarray(srcOff, srcOff + INSTANCE_FLOATS), visibleCount * INSTANCE_FLOATS)
    visibleCount += 1
  }

  return {
    visibleInstances: out.slice(0, visibleCount * INSTANCE_FLOATS),
    visibleCount,
    backend: 'cpu',
  }
}

/** WebGPU Compute pipeline manager with transparent CPU fallback and device-lost handling. */
export class WebGpuComputeEngine {
  private device: WebGpuDeviceLike | null
  private heatmapPipeline: WebGpuComputePipelineLike | null = null
  private clusterPipeline: WebGpuComputePipelineLike | null = null
  private cullPipeline: WebGpuComputePipelineLike | null = null
  private cullUniformBuf: WebGpuBufferLike | null = null
  private readonly lostListeners = new Set<(reason: string) => void>()
  private disposed = false

  private constructor(device: WebGpuDeviceLike | null) {
    this.device = device
    if (device) {
      this.compilePipelines(device)
      if (device.lost) {
        void device.lost.then((info) => {
          if (this.disposed) return
          this.device = null
          this.heatmapPipeline = null
          this.clusterPipeline = null
          this.cullPipeline = null
          this.cullUniformBuf = null
          const reason = info.message || info.reason || 'device-lost'
          for (const listener of this.lostListeners) {
            listener(reason)
          }
        })
      }
    }
  }

  static isSupported(): boolean {
    return isWebGpuAvailable()
  }

  static async create(options: ComputeEngineOptions = {}): Promise<WebGpuComputeEngine> {
    if (options.device) {
      return new WebGpuComputeEngine(options.device)
    }
    const gpu = getNavigatorGpu()
    if (!gpu) {
      if (options.requireWebGpu) {
        throw new Error('WebGPU is not available in this runtime')
      }
      return new WebGpuComputeEngine(null)
    }
    const adapter = await gpu.requestAdapter({
      powerPreference: options.powerPreference ?? 'high-performance',
    })
    if (!adapter) {
      if (options.requireWebGpu) {
        throw new Error('WebGPU adapter request returned null')
      }
      return new WebGpuComputeEngine(null)
    }
    const device = await adapter.requestDevice({ label: 'katanaview-compute' })
    if (!device) {
      if (options.requireWebGpu) {
        throw new Error('WebGPU device request returned null')
      }
      return new WebGpuComputeEngine(null)
    }
    return new WebGpuComputeEngine(device)
  }

  private compilePipelines(device: WebGpuDeviceLike): void {
    const heatModule = device.createShaderModule({
      label: 'heatmap_normalize.wgsl',
      code: HEATMAP_NORMALIZE_WGSL,
    })
    this.heatmapPipeline = device.createComputePipeline({
      label: 'heatmap_normalize_pipeline',
      layout: 'auto',
      compute: { module: heatModule, entryPoint: 'main' },
    })

    const clusterModule = device.createShaderModule({
      label: 'cluster_scan.wgsl',
      code: CLUSTER_SCAN_WGSL,
    })
    this.clusterPipeline = device.createComputePipeline({
      label: 'cluster_scan_pipeline',
      layout: 'auto',
      compute: { module: clusterModule, entryPoint: 'main' },
    })

    const cullModule = device.createShaderModule({
      label: 'footprint_cull.wgsl',
      code: FOOTPRINT_CULL_WGSL,
    })
    this.cullPipeline = device.createComputePipeline({
      label: 'footprint_cull_pipeline',
      layout: 'auto',
      compute: { module: cullModule, entryPoint: 'main' },
    })
  }

  getBackend(): ComputeBackendKind {
    return this.device !== null ? 'webgpu' : 'cpu'
  }

  onDeviceLost(listener: (reason: string) => void): () => void {
    this.lostListeners.add(listener)
    return () => {
      this.lostListeners.delete(listener)
    }
  }

  /** Normalizes a 128x256 HeatTile and computes terrain heights + surface normals. */
  async normalizeHeatmapTile(
    rawTile: Float32Array,
    params: HeatmapNormalizeParams,
  ): Promise<Float32Array> {
    if (!this.device || !this.heatmapPipeline) {
      return normalizeHeatmapTileCpu(rawTile, params)
    }
    const device = this.device
    const width = params.width ?? HEAT_TILE_COLUMNS
    const height = params.height ?? HEAT_ROWS
    const cellCount = width * height
    const outBytes = cellCount * NORMALIZED_CELL_FLOATS * 4

    const uniformBuf = device.createBuffer({
      label: 'heatmap_params',
      size: HEATMAP_PARAMS_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    })
    const inputBuf = device.createBuffer({
      label: 'heatmap_raw_tile',
      size: Math.max(4, rawTile.byteLength),
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    })
    const outputBuf = device.createBuffer({
      label: 'heatmap_normalized_out',
      size: Math.max(16, outBytes),
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
    })
    const readbackBuf = device.createBuffer({
      label: 'heatmap_readback',
      size: Math.max(16, outBytes),
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
    })

    try {
      device.queue.writeBuffer(uniformBuf, 0, packHeatmapParams(params))
      device.queue.writeBuffer(inputBuf, 0, rawTile)

      const bindGroup = device.createBindGroup({
        label: 'heatmap_normalize_bg',
        layout: this.heatmapPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: inputBuf } },
          { binding: 2, resource: { buffer: outputBuf } },
        ],
      })

      const encoder = device.createCommandEncoder({ label: 'heatmap_normalize_enc' })
      const pass = encoder.beginComputePass({ label: 'heatmap_normalize_pass' })
      pass.setPipeline(this.heatmapPipeline)
      pass.setBindGroup(0, bindGroup)
      pass.dispatchWorkgroups(Math.ceil(width / 16), Math.ceil(height / 16), 1)
      pass.end()
      encoder.copyBufferToBuffer(outputBuf, 0, readbackBuf, 0, outBytes)
      device.queue.submit([encoder.finish()])

      await readbackBuf.mapAsync(GPU_MAP_MODE.READ, 0, outBytes)
      const copy = new Float32Array(readbackBuf.getMappedRange(0, outBytes).slice(0))
      readbackBuf.unmap()
      return copy
    } finally {
      uniformBuf.destroy()
      inputBuf.destroy()
      outputBuf.destroy()
      readbackBuf.destroy()
    }
  }

  /** Evaluates parallel Cluster Search predicates over packed 32-byte FootprintCells. */
  async scanClusters(cellsBuffer: ArrayBuffer, params: ClusterScanParams): Promise<ClusterScanResult> {
    if (!this.device || !this.clusterPipeline || params.cellCount === 0) {
      return scanClustersCpu(cellsBuffer, params)
    }
    const device = this.device
    const matchBytes = Math.max(4, params.maxMatches * 4)
    const counterBytes = 8

    const uniformBuf = device.createBuffer({
      label: 'cluster_scan_params',
      size: CLUSTER_SCAN_PARAMS_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    })
    const cellsBuf = device.createBuffer({
      label: 'cluster_scan_cells',
      size: Math.max(FOOTPRINT_CELL_BYTES, cellsBuffer.byteLength),
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    })
    const matchesBuf = device.createBuffer({
      label: 'cluster_scan_matches',
      size: matchBytes,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
    })
    const counterBuf = device.createBuffer({
      label: 'cluster_scan_counter',
      size: counterBytes,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC | GPU_BUFFER_USAGE.COPY_DST,
    })
    const readMatchesBuf = device.createBuffer({
      label: 'cluster_scan_matches_read',
      size: matchBytes,
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
    })
    const readCounterBuf = device.createBuffer({
      label: 'cluster_scan_counter_read',
      size: counterBytes,
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
    })

    try {
      device.queue.writeBuffer(uniformBuf, 0, packClusterScanParams(params))
      device.queue.writeBuffer(cellsBuf, 0, cellsBuffer)
      device.queue.writeBuffer(counterBuf, 0, new Uint32Array([0, 0]))

      const bindGroup = device.createBindGroup({
        label: 'cluster_scan_bg',
        layout: this.clusterPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: cellsBuf } },
          { binding: 2, resource: { buffer: matchesBuf } },
          { binding: 3, resource: { buffer: counterBuf } },
        ],
      })

      const encoder = device.createCommandEncoder({ label: 'cluster_scan_enc' })
      const pass = encoder.beginComputePass({ label: 'cluster_scan_pass' })
      pass.setPipeline(this.clusterPipeline)
      pass.setBindGroup(0, bindGroup)
      const [wgX, wgY] = compute2dDispatch(params.cellCount, 64)
      pass.dispatchWorkgroups(wgX, wgY, 1)
      pass.end()
      encoder.copyBufferToBuffer(matchesBuf, 0, readMatchesBuf, 0, matchBytes)
      encoder.copyBufferToBuffer(counterBuf, 0, readCounterBuf, 0, counterBytes)
      device.queue.submit([encoder.finish()])

      await Promise.all([
        readCounterBuf.mapAsync(GPU_MAP_MODE.READ, 0, counterBytes),
        readMatchesBuf.mapAsync(GPU_MAP_MODE.READ, 0, matchBytes),
      ])
      const counterView = new Uint32Array(readCounterBuf.getMappedRange(0, counterBytes).slice(0))
      const totalMatches = counterView[0] ?? 0
      const overflowCount = counterView[1] ?? 0
      const kept = Math.min(totalMatches, params.maxMatches)
      const matchIndices =
        kept > 0
          ? new Uint32Array(readMatchesBuf.getMappedRange(0, kept * 4).slice(0))
          : new Uint32Array(0)
      readCounterBuf.unmap()
      readMatchesBuf.unmap()

      return {
        matchIndices,
        totalMatches,
        overflowCount,
        backend: 'webgpu',
      }
    } finally {
      uniformBuf.destroy()
      cellsBuf.destroy()
      matchesBuf.destroy()
      counterBuf.destroy()
      readMatchesBuf.destroy()
      readCounterBuf.destroy()
    }
  }

  /**
   * Zero-readback GPU-only frustum culling into a persistent VRAM instance buffer and
   * DrawIndexedIndirect argument buffer (index_count = 6 for a 2-triangle quad).
   */
  dispatchFootprintCullIndirect(dispatch: IndirectCullDispatch): boolean {
    if (!this.device || !this.cullPipeline || dispatch.params.instanceCount === 0) {
      return false
    }
    const device = this.device
    // Reuse a persistent streaming uniform buffer (Chart ADR 0017 / Tern lib/gfx webgpu pattern)
    // so submitted command buffers never reference a synchronously destroyed GPUBuffer.
    this.cullUniformBuf ??= device.createBuffer({
      label: 'footprint_cull_params',
      size: FOOTPRINT_CULL_PARAMS_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    })
    const uniformBuf = this.cullUniformBuf

    device.queue.writeBuffer(uniformBuf, 0, packFootprintCullParams(dispatch.params))
    device.queue.writeBuffer(dispatch.indirectBuffer, 0, new Uint32Array([6, 0, 0, 0, 0]))

    const bindGroup = device.createBindGroup({
      label: 'footprint_cull_bg',
      layout: this.cullPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: { buffer: dispatch.srcBuffer } },
        { binding: 2, resource: { buffer: dispatch.dstBuffer } },
        { binding: 3, resource: { buffer: dispatch.indirectBuffer } },
      ],
    })

    const encoder = device.createCommandEncoder({ label: 'footprint_cull_enc' })
    const pass = encoder.beginComputePass({ label: 'footprint_cull_pass' })
    pass.setPipeline(this.cullPipeline)
    pass.setBindGroup(0, bindGroup)
    const [wgX, wgY] = compute2dDispatch(dispatch.params.instanceCount, 64)
    pass.dispatchWorkgroups(wgX, wgY, 1)
    pass.end()
    device.queue.submit([encoder.finish()])
    return true
  }

  /** Frustum-culls packed 16-float footprint instances with readback (or CPU fallback). */
  async cullFootprintInstances(
    srcInstances: Float32Array,
    params: FootprintCullParams,
  ): Promise<FootprintCullResult> {
    if (!this.device || !this.cullPipeline || params.instanceCount === 0) {
      return cullFootprintInstancesCpu(srcInstances, params)
    }
    const device = this.device
    const dstBytes = Math.max(64, params.maxVisible * INSTANCE_FLOATS * 4)

    const srcBuf = device.createBuffer({
      label: 'footprint_cull_src',
      size: Math.max(64, srcInstances.byteLength),
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    })
    const dstBuf = device.createBuffer({
      label: 'footprint_cull_dst',
      size: dstBytes,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
    })
    const indirectBuf = device.createBuffer({
      label: 'footprint_cull_indirect',
      size: DRAW_INDIRECT_BYTES,
      usage:
        GPU_BUFFER_USAGE.STORAGE |
        GPU_BUFFER_USAGE.INDIRECT |
        GPU_BUFFER_USAGE.COPY_SRC |
        GPU_BUFFER_USAGE.COPY_DST,
    })
    const readDstBuf = device.createBuffer({
      label: 'footprint_cull_dst_read',
      size: dstBytes,
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
    })
    const readIndirectBuf = device.createBuffer({
      label: 'footprint_cull_indirect_read',
      size: DRAW_INDIRECT_BYTES,
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
    })

    try {
      device.queue.writeBuffer(srcBuf, 0, srcInstances)
      this.dispatchFootprintCullIndirect({
        srcBuffer: srcBuf,
        dstBuffer: dstBuf,
        indirectBuffer: indirectBuf,
        params,
      })

      const copyEncoder = device.createCommandEncoder({ label: 'footprint_cull_copy' })
      copyEncoder.copyBufferToBuffer(dstBuf, 0, readDstBuf, 0, dstBytes)
      copyEncoder.copyBufferToBuffer(indirectBuf, 0, readIndirectBuf, 0, DRAW_INDIRECT_BYTES)
      device.queue.submit([copyEncoder.finish()])

      await Promise.all([
        readIndirectBuf.mapAsync(GPU_MAP_MODE.READ, 0, DRAW_INDIRECT_BYTES),
        readDstBuf.mapAsync(GPU_MAP_MODE.READ, 0, dstBytes),
      ])
      const indirectView = new Uint32Array(readIndirectBuf.getMappedRange(0, DRAW_INDIRECT_BYTES).slice(0))
      const visibleCount = indirectView[1] ?? 0
      const kept = Math.min(visibleCount, params.maxVisible)
      const visibleInstances =
        kept > 0
          ? new Float32Array(readDstBuf.getMappedRange(0, kept * INSTANCE_FLOATS * 4).slice(0))
          : new Float32Array(0)
      readIndirectBuf.unmap()
      readDstBuf.unmap()

      return {
        visibleInstances,
        visibleCount,
        backend: 'webgpu',
      }
    } finally {
      srcBuf.destroy()
      dstBuf.destroy()
      indirectBuf.destroy()
      readDstBuf.destroy()
      readIndirectBuf.destroy()
    }
  }

  dispose(): void {
    this.disposed = true
    this.lostListeners.clear()
    this.cullUniformBuf?.destroy()
    this.cullUniformBuf = null
    this.heatmapPipeline = null
    this.clusterPipeline = null
    this.cullPipeline = null
    if (this.device?.destroy) {
      this.device.destroy()
    }
    this.device = null
  }
}
