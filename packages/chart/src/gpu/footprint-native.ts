// SPDX-License-Identifier: AGPL-3.0-only
// Route B thin native WebGPU footprint renderer (zero Three.js imports).
// Shares one WebGPU device with WebGpuComputeEngine so footprint_cull.wgsl writes
// dst_instances and DrawIndexedIndirectArgs directly into VRAM consumed by footprint_render.wgsl
// with zero CPU readback.

import {
  DRAW_INDIRECT_BYTES,
  GPU_BUFFER_USAGE,
  WebGpuComputeEngine,
  type FootprintCullParams,
  type WebGpuBindGroupLayoutLike,
  type WebGpuBindGroupLike,
  type WebGpuBufferLike,
  type WebGpuCommandEncoderLike,
  type WebGpuDeviceLike,
  type WebGpuQueueLike,
  type WebGpuShaderModuleLike,
} from './compute-engine'
import { FOOTPRINT_RENDER_WGSL } from './shaders/wgsl-sources'

/** Exact byte size of WGSL FootprintViewUniforms (20 x f32 = 80B, 16-byte aligned). */
export const FOOTPRINT_VIEW_UNIFORMS_BYTES = 80
/** Matches 4 x vec4<f32> instance packing in footprint_cull.wgsl and footprint_render.wgsl. */
export const FOOTPRINT_INSTANCE_FLOATS = 16
export const FOOTPRINT_INSTANCE_BYTES = FOOTPRINT_INSTANCE_FLOATS * 4
export const QUAD_INDEX_COUNT = 6
export const QUAD_INDICES = new Uint16Array([0, 1, 2, 2, 1, 3])

const DEFAULT_INSTANCE_CAPACITY = 256
const QUAD_INDEX_BUFFER_BYTES = 12
const GLYPH_MIN_EM_OFFSET = -1e30

export const GPU_TEXTURE_USAGE = {
  COPY_SRC: 0x01,
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  STORAGE_BINDING: 0x08,
  RENDER_ATTACHMENT: 0x10,
} as const

export interface NativeWebGpuTextureViewLike {
  readonly label?: string
}

export interface NativeWebGpuTextureLike {
  createView(): NativeWebGpuTextureViewLike
  destroy(): void
}

export interface NativeWebGpuSamplerLike {
  readonly label?: string
}

export type NativeWebGpuBindGroupResource =
  | { readonly buffer: WebGpuBufferLike }
  | NativeWebGpuTextureViewLike
  | NativeWebGpuSamplerLike

export interface NativeWebGpuRenderPipelineLike {
  getBindGroupLayout(index: number): WebGpuBindGroupLayoutLike
}

export interface NativeWebGpuRenderPassEncoderLike {
  setPipeline(pipeline: NativeWebGpuRenderPipelineLike): void
  setBindGroup(index: number, bindGroup: WebGpuBindGroupLike): void
  setIndexBuffer(buffer: WebGpuBufferLike, indexFormat: 'uint16' | 'uint32', offset?: number, size?: number): void
  drawIndexedIndirect(indirectBuffer: WebGpuBufferLike, indirectOffset: number): void
  end(): void
}

export interface NativeWebGpuRenderPassDescriptor {
  readonly label?: string
  readonly colorAttachments: readonly {
    readonly view: NativeWebGpuTextureViewLike
    readonly loadOp: 'clear' | 'load'
    readonly storeOp: 'store' | 'discard'
    readonly clearValue?: { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
  }[]
}

export interface NativeWebGpuCommandEncoderLike extends WebGpuCommandEncoderLike {
  beginRenderPass(descriptor: NativeWebGpuRenderPassDescriptor): NativeWebGpuRenderPassEncoderLike
}

export interface NativeWebGpuQueueLike extends WebGpuQueueLike {
  writeTexture(
    destination: {
      readonly texture: NativeWebGpuTextureLike
      readonly origin?: { readonly x?: number; readonly y?: number; readonly z?: number }
    },
    data: ArrayBuffer | ArrayBufferView,
    dataLayout: {
      readonly offset?: number
      readonly bytesPerRow?: number
      readonly rowsPerImage?: number
    },
    size: { readonly width: number; readonly height?: number; readonly depthOrArrayLayers?: number },
  ): void
}

export interface NativeWebGpuRenderPipelineDescriptor {
  readonly label?: string
  readonly layout: 'auto'
  readonly vertex: {
    readonly module: WebGpuShaderModuleLike
    readonly entryPoint: string
  }
  readonly fragment: {
    readonly module: WebGpuShaderModuleLike
    readonly entryPoint: string
    readonly targets: readonly {
      readonly format: string
      readonly blend?: {
        readonly color: { readonly srcFactor: string; readonly dstFactor: string; readonly operation: string }
        readonly alpha: { readonly srcFactor: string; readonly dstFactor: string; readonly operation: string }
      }
    }[]
  }
  readonly primitive?: {
    readonly topology?: string
    readonly cullMode?: string
  }
}

export interface NativeWebGpuTextureDescriptor {
  readonly label?: string
  readonly size: { readonly width: number; readonly height: number; readonly depthOrArrayLayers?: number }
  readonly format: string
  readonly usage: number
}

export interface NativeWebGpuSamplerDescriptor {
  readonly label?: string
  readonly magFilter?: 'nearest' | 'linear'
  readonly minFilter?: 'nearest' | 'linear'
  readonly addressModeU?: 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
  readonly addressModeV?: 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
}

export interface NativeWebGpuDeviceLike extends WebGpuDeviceLike {
  readonly queue: NativeWebGpuQueueLike
  createRenderPipeline(descriptor: NativeWebGpuRenderPipelineDescriptor): NativeWebGpuRenderPipelineLike
  createTexture(descriptor: NativeWebGpuTextureDescriptor): NativeWebGpuTextureLike
  createSampler(descriptor?: NativeWebGpuSamplerDescriptor): NativeWebGpuSamplerLike
  createBindGroup(descriptor: {
    readonly layout: WebGpuBindGroupLayoutLike
    readonly entries: readonly {
      readonly binding: number
      readonly resource: NativeWebGpuBindGroupResource
    }[]
    readonly label?: string
  }): WebGpuBindGroupLike
  createCommandEncoder(descriptor?: { readonly label?: string }): NativeWebGpuCommandEncoderLike
}

export interface FootprintViewUniformsInput {
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly x0: number
  readonly spacing: number
  readonly barWidth: number
  readonly y0: number
  readonly dy: number
  readonly scale: number
  readonly line: number
  readonly glyphRow: number
  readonly glyphSize: number
  readonly glyphGap: number
  readonly glyphInset: number
  readonly cellWidth: number
  readonly cellHeight: number
  readonly pad: number
  readonly atlasWidth: number
  readonly atlasHeight: number
  readonly halfRows: number
}

export interface NativeFootprintRendererOptions {
  readonly device: NativeWebGpuDeviceLike
  readonly colorFormat?: string
  readonly initialCapacity?: number
  readonly computeEngine?: WebGpuComputeEngine
}

export interface NativeFootprintAtlasDirtyRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface NativeFootprintCullRange {
  readonly minBar: number
  readonly maxBar: number
  readonly minPriceRel: number
  readonly maxPriceRel: number
  readonly minAlpha?: number
  readonly minRatio?: number
}

export interface NativeFootprintFrameInput {
  readonly colorTarget: NativeWebGpuTextureViewLike
  readonly view: FootprintViewUniformsInput
  readonly cull: NativeFootprintCullRange
  readonly clearColor?: readonly [number, number, number, number]
  readonly loadOp?: 'clear' | 'load'
}

export interface NativeFootprintFrameStats {
  readonly cellsDispatched: boolean
  readonly glyphsDispatched: boolean
  readonly drewCells: boolean
  readonly drewGlyphs: boolean
}

interface InstanceStream {
  srcBuf: WebGpuBufferLike
  dstBuf: WebGpuBufferLike
  indirectBuf: WebGpuBufferLike
  capacity: number
  count: number
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

/** Returns true only when the opt-in Route B native WebGPU footprint flag is explicitly enabled. */
export function isNativeWebGpuFootprintEnabled(): boolean {
  return (globalThis as { katanaFootprintNativeWebGpu?: boolean }).katanaFootprintNativeWebGpu === true
}

/**
 * Packs FootprintViewUniformsInput into the exact 80-byte (20 x f32, 16B-aligned)
 * little-endian uniform buffer read by footprint_render.wgsl, clamping non-finite values
 * and protecting every denominator against zero.
 */
export function packFootprintViewUniforms(input: FootprintViewUniformsInput): ArrayBuffer {
  const buf = new ArrayBuffer(FOOTPRINT_VIEW_UNIFORMS_BYTES)
  const view = new DataView(buf)
  view.setFloat32(0, Math.max(1, finiteOr(input.width, 1)), true)
  view.setFloat32(4, Math.max(1, finiteOr(input.height, 1)), true)
  view.setFloat32(8, Math.max(1, finiteOr(input.dpr, 1)), true)
  view.setFloat32(12, finiteOr(input.x0, 0), true)
  view.setFloat32(16, finiteOr(input.spacing, 0), true)
  view.setFloat32(20, Math.max(0, finiteOr(input.barWidth, 1)), true)
  view.setFloat32(24, finiteOr(input.y0, 0), true)
  view.setFloat32(28, finiteOr(input.dy, 0), true)
  view.setFloat32(32, finiteOr(input.scale, 0), true)
  view.setFloat32(36, Math.max(0, finiteOr(input.line, 1)), true)
  view.setFloat32(40, Math.max(0, finiteOr(input.glyphRow, 0)), true)
  view.setFloat32(44, Math.max(0, finiteOr(input.glyphSize, 0)), true)
  view.setFloat32(48, finiteOr(input.glyphGap, 0), true)
  view.setFloat32(52, finiteOr(input.glyphInset, 0), true)
  view.setFloat32(56, Math.max(1, finiteOr(input.cellWidth, 1)), true)
  view.setFloat32(60, Math.max(1, finiteOr(input.cellHeight, 1)), true)
  view.setFloat32(64, Math.max(0, finiteOr(input.pad, 0)), true)
  view.setFloat32(68, Math.max(1, finiteOr(input.atlasWidth, 1)), true)
  view.setFloat32(72, Math.max(1, finiteOr(input.atlasHeight, 1)), true)
  view.setFloat32(76, Math.max(1, finiteOr(input.halfRows, 1)), true)
  return buf
}

/**
 * Single-device native WebGPU footprint renderer.
 * Runs GPU frustum culling into persistent VRAM buffers via WebGpuComputeEngine and draws
 * directly via DrawIndexedIndirect with zero Three.js and zero CPU readback.
 */
export class NativeFootprintRenderer {
  private readonly device: NativeWebGpuDeviceLike
  private readonly computeEngine: WebGpuComputeEngine
  private readonly ownsComputeEngine: boolean
  private readonly cellPipeline: NativeWebGpuRenderPipelineLike
  private readonly glyphPipeline: NativeWebGpuRenderPipelineLike
  private readonly quadIndexBuf: WebGpuBufferLike
  private readonly viewUniformBuf: WebGpuBufferLike
  private readonly atlasSampler: NativeWebGpuSamplerLike
  private readonly cellStream: InstanceStream
  private readonly glyphStream: InstanceStream
  private cellBindGroup: WebGpuBindGroupLike
  private glyphBindGroup: WebGpuBindGroupLike
  private atlasTexture: NativeWebGpuTextureLike
  private atlasView: NativeWebGpuTextureViewLike
  private atlasWidth = 1
  private atlasHeight = 1
  private lost = false
  private disposed = false
  private readonly unsubscribeLost: () => void

  private constructor(
    device: NativeWebGpuDeviceLike,
    computeEngine: WebGpuComputeEngine,
    ownsComputeEngine: boolean,
    colorFormat: string,
    initialCapacity: number,
  ) {
    this.device = device
    this.computeEngine = computeEngine
    this.ownsComputeEngine = ownsComputeEngine

    const shaderModule = device.createShaderModule({
      label: 'footprint_render.wgsl',
      code: FOOTPRINT_RENDER_WGSL,
    })

    const blend = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    } as const

    this.cellPipeline = device.createRenderPipeline({
      label: 'footprint_cell_pipeline',
      layout: 'auto',
      vertex: { module: shaderModule, entryPoint: 'vs_cell' },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_cell',
        targets: [{ format: colorFormat, blend }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    })

    this.glyphPipeline = device.createRenderPipeline({
      label: 'footprint_glyph_pipeline',
      layout: 'auto',
      vertex: { module: shaderModule, entryPoint: 'vs_glyph' },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_glyph',
        targets: [{ format: colorFormat, blend }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    })

    this.quadIndexBuf = device.createBuffer({
      label: 'footprint_quad_indices',
      size: QUAD_INDEX_BUFFER_BYTES,
      usage: GPU_BUFFER_USAGE.INDEX | GPU_BUFFER_USAGE.COPY_DST,
    })
    device.queue.writeBuffer(this.quadIndexBuf, 0, QUAD_INDICES)

    this.viewUniformBuf = device.createBuffer({
      label: 'footprint_view_uniforms',
      size: FOOTPRINT_VIEW_UNIFORMS_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    })

    const cap = Math.max(1, Math.floor(initialCapacity))
    this.cellStream = this.createStream('cell', cap)
    this.glyphStream = this.createStream('glyph', cap)

    this.atlasSampler = device.createSampler({
      label: 'footprint_atlas_sampler',
      magFilter: 'nearest',
      minFilter: 'nearest',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    })
    this.atlasTexture = this.createAtlasTexture(1, 1)
    this.atlasView = this.atlasTexture.createView()
    device.queue.writeTexture(
      { texture: this.atlasTexture },
      new Uint8Array(4),
      { bytesPerRow: 4, rowsPerImage: 1 },
      { width: 1, height: 1, depthOrArrayLayers: 1 },
    )

    this.cellBindGroup = this.buildCellBindGroup()
    this.glyphBindGroup = this.buildGlyphBindGroup()

    this.unsubscribeLost = computeEngine.onDeviceLost(() => {
      this.lost = true
    })
  }

  static async create(options: NativeFootprintRendererOptions): Promise<NativeFootprintRenderer> {
    const ownsComputeEngine = options.computeEngine === undefined
    const computeEngine =
      options.computeEngine ?? (await WebGpuComputeEngine.create({ device: options.device, requireWebGpu: true }))
    return new NativeFootprintRenderer(
      options.device,
      computeEngine,
      ownsComputeEngine,
      options.colorFormat ?? 'bgra8unorm',
      options.initialCapacity ?? DEFAULT_INSTANCE_CAPACITY,
    )
  }

  get isLost(): boolean {
    return this.lost
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  getCellCapacity(): number {
    return this.cellStream.capacity
  }

  getGlyphCapacity(): number {
    return this.glyphStream.capacity
  }

  getCellCount(): number {
    return this.cellStream.count
  }

  getGlyphCount(): number {
    return this.glyphStream.count
  }

  getAtlasSize(): readonly [number, number] {
    return [this.atlasWidth, this.atlasHeight]
  }

  getComputeEngine(): WebGpuComputeEngine {
    return this.computeEngine
  }

  /** Uploads packed 16-float cell instances into persistent VRAM, growing buffers on demand. */
  uploadCells(instances: Float32Array, instanceCount?: number): void {
    if (this.disposed) return
    const count = Math.max(0, instanceCount ?? Math.floor(instances.length / FOOTPRINT_INSTANCE_FLOATS))
    if (this.ensureStreamCapacity('cell', this.cellStream, count)) {
      this.cellBindGroup = this.buildCellBindGroup()
    }
    if (count > 0) {
      this.device.queue.writeBuffer(
        this.cellStream.srcBuf,
        0,
        instances.subarray(0, count * FOOTPRINT_INSTANCE_FLOATS),
      )
    }
    this.cellStream.count = count
  }

  /** Uploads packed 16-float glyph instances into persistent VRAM, growing buffers on demand. */
  uploadGlyphs(instances: Float32Array, instanceCount?: number): void {
    if (this.disposed) return
    const count = Math.max(0, instanceCount ?? Math.floor(instances.length / FOOTPRINT_INSTANCE_FLOATS))
    if (this.ensureStreamCapacity('glyph', this.glyphStream, count)) {
      this.glyphBindGroup = this.buildGlyphBindGroup()
    }
    if (count > 0) {
      this.device.queue.writeBuffer(
        this.glyphStream.srcBuf,
        0,
        instances.subarray(0, count * FOOTPRINT_INSTANCE_FLOATS),
      )
    }
    this.glyphStream.count = count
  }

  /** Uploads RGBA8 atlas pixels, reallocating the GPU texture on size change or updating only dirty rows. */
  uploadAtlas(
    pixels: Uint8Array,
    width: number,
    height: number,
    dirtyRect?: NativeFootprintAtlasDirtyRect | null,
  ): void {
    if (this.disposed || width <= 0 || height <= 0) return
    const resized = width !== this.atlasWidth || height !== this.atlasHeight
    if (resized) {
      this.atlasTexture.destroy()
      this.atlasTexture = this.createAtlasTexture(width, height)
      this.atlasView = this.atlasTexture.createView()
      this.atlasWidth = width
      this.atlasHeight = height
      this.glyphBindGroup = this.buildGlyphBindGroup()
    }

    const bytesPerRow = width * 4
    if (!resized && dirtyRect && dirtyRect.width > 0 && dirtyRect.height > 0) {
      const x = Math.max(0, Math.min(width - 1, Math.floor(dirtyRect.x)))
      const y = Math.max(0, Math.min(height - 1, Math.floor(dirtyRect.y)))
      const w = Math.max(1, Math.min(width - x, Math.ceil(dirtyRect.width)))
      const h = Math.max(1, Math.min(height - y, Math.ceil(dirtyRect.height)))
      this.device.queue.writeTexture(
        { texture: this.atlasTexture, origin: { x, y, z: 0 } },
        pixels,
        { offset: y * bytesPerRow + x * 4, bytesPerRow, rowsPerImage: height },
        { width: w, height: h, depthOrArrayLayers: 1 },
      )
      return
    }

    this.device.queue.writeTexture(
      { texture: this.atlasTexture, origin: { x: 0, y: 0, z: 0 } },
      pixels,
      { offset: 0, bytesPerRow, rowsPerImage: height },
      { width, height, depthOrArrayLayers: 1 },
    )
  }

  /**
   * Executes single-device GPU frustum culling followed by indexed indirect drawing
   * for cells and glyphs with zero CPU readback.
   */
  renderFrame(frame: NativeFootprintFrameInput): NativeFootprintFrameStats {
    if (this.disposed || this.lost) {
      return { cellsDispatched: false, glyphsDispatched: false, drewCells: false, drewGlyphs: false }
    }

    this.device.queue.writeBuffer(this.viewUniformBuf, 0, packFootprintViewUniforms(frame.view))

    const cellCullParams: FootprintCullParams = {
      instanceCount: this.cellStream.count,
      maxVisible: this.cellStream.capacity,
      minBar: frame.cull.minBar,
      maxBar: frame.cull.maxBar,
      minPriceRel: frame.cull.minPriceRel,
      maxPriceRel: frame.cull.maxPriceRel,
      minAlpha: frame.cull.minAlpha,
      minRatio: frame.cull.minRatio,
    }
    const cellsDispatched =
      this.cellStream.count > 0 &&
      this.computeEngine.dispatchFootprintCullIndirect({
        srcBuffer: this.cellStream.srcBuf,
        dstBuffer: this.cellStream.dstBuf,
        indirectBuffer: this.cellStream.indirectBuf,
        params: cellCullParams,
      })

    // Glyph g1.z holds horizontal em offset (negative for centered/right-aligned labels),
    // so override minRatio to a large finite negative lower bound to keep NaN rejection intact.
    const glyphCullParams: FootprintCullParams = {
      instanceCount: this.glyphStream.count,
      maxVisible: this.glyphStream.capacity,
      minBar: frame.cull.minBar,
      maxBar: frame.cull.maxBar,
      minPriceRel: frame.cull.minPriceRel,
      maxPriceRel: frame.cull.maxPriceRel,
      minAlpha: frame.cull.minAlpha,
      minRatio: GLYPH_MIN_EM_OFFSET,
    }
    const glyphsDispatched =
      this.glyphStream.count > 0 &&
      this.computeEngine.dispatchFootprintCullIndirect({
        srcBuffer: this.glyphStream.srcBuf,
        dstBuffer: this.glyphStream.dstBuf,
        indirectBuffer: this.glyphStream.indirectBuf,
        params: glyphCullParams,
      })

    const [r, g, b, a] = frame.clearColor ?? [0, 0, 0, 0]
    const encoder = this.device.createCommandEncoder({ label: 'footprint_native_render_enc' })
    const pass = encoder.beginRenderPass({
      label: 'footprint_native_render_pass',
      colorAttachments: [
        {
          view: frame.colorTarget,
          loadOp: frame.loadOp ?? 'clear',
          storeOp: 'store',
          clearValue: { r, g, b, a },
        },
      ],
    })

    if (cellsDispatched) {
      pass.setPipeline(this.cellPipeline)
      pass.setBindGroup(0, this.cellBindGroup)
      pass.setIndexBuffer(this.quadIndexBuf, 'uint16')
      pass.drawIndexedIndirect(this.cellStream.indirectBuf, 0)
    }

    if (glyphsDispatched) {
      pass.setPipeline(this.glyphPipeline)
      pass.setBindGroup(0, this.glyphBindGroup)
      pass.setIndexBuffer(this.quadIndexBuf, 'uint16')
      pass.drawIndexedIndirect(this.glyphStream.indirectBuf, 0)
    }

    pass.end()
    this.device.queue.submit([encoder.finish()])

    return {
      cellsDispatched,
      glyphsDispatched,
      drewCells: cellsDispatched,
      drewGlyphs: glyphsDispatched,
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeLost()
    this.cellStream.srcBuf.destroy()
    this.cellStream.dstBuf.destroy()
    this.cellStream.indirectBuf.destroy()
    this.glyphStream.srcBuf.destroy()
    this.glyphStream.dstBuf.destroy()
    this.glyphStream.indirectBuf.destroy()
    this.quadIndexBuf.destroy()
    this.viewUniformBuf.destroy()
    this.atlasTexture.destroy()
    if (this.ownsComputeEngine) {
      this.computeEngine.dispose()
    }
  }

  private createStream(tag: 'cell' | 'glyph', capacity: number): InstanceStream {
    const byteSize = Math.max(FOOTPRINT_INSTANCE_BYTES, capacity * FOOTPRINT_INSTANCE_BYTES)
    return {
      srcBuf: this.device.createBuffer({
        label: `footprint_${tag}_src`,
        size: byteSize,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      }),
      dstBuf: this.device.createBuffer({
        label: `footprint_${tag}_dst`,
        size: byteSize,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
      }),
      indirectBuf: this.device.createBuffer({
        label: `footprint_${tag}_indirect`,
        size: DRAW_INDIRECT_BYTES,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.INDIRECT | GPU_BUFFER_USAGE.COPY_DST,
      }),
      capacity,
      count: 0,
    }
  }

  private ensureStreamCapacity(tag: 'cell' | 'glyph', stream: InstanceStream, needed: number): boolean {
    if (needed <= stream.capacity) return false
    const grown = Math.max(needed, Math.ceil(stream.capacity * 1.5))
    const byteSize = grown * FOOTPRINT_INSTANCE_BYTES
    stream.srcBuf.destroy()
    stream.dstBuf.destroy()
    stream.srcBuf = this.device.createBuffer({
      label: `footprint_${tag}_src`,
      size: byteSize,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    })
    stream.dstBuf = this.device.createBuffer({
      label: `footprint_${tag}_dst`,
      size: byteSize,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
    })
    stream.capacity = grown
    return true
  }

  private createAtlasTexture(width: number, height: number): NativeWebGpuTextureLike {
    return this.device.createTexture({
      label: 'footprint_atlas_tex',
      size: { width, height, depthOrArrayLayers: 1 },
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    })
  }

  private buildCellBindGroup(): WebGpuBindGroupLike {
    return this.device.createBindGroup({
      label: 'footprint_cell_bg',
      layout: this.cellPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.viewUniformBuf } },
        { binding: 1, resource: { buffer: this.cellStream.dstBuf } },
      ],
    })
  }

  private buildGlyphBindGroup(): WebGpuBindGroupLike {
    return this.device.createBindGroup({
      label: 'footprint_glyph_bg',
      layout: this.glyphPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.viewUniformBuf } },
        { binding: 1, resource: { buffer: this.glyphStream.dstBuf } },
        { binding: 2, resource: this.atlasView },
        { binding: 3, resource: this.atlasSampler },
      ],
    })
  }
}
