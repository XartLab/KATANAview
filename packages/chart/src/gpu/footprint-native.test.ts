// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  DRAW_INDIRECT_BYTES,
  cullFootprintInstancesCpu,
  type WebGpuBindGroupLike,
  type WebGpuBufferLike,
  type WebGpuComputePipelineLike,
} from './compute-engine'
import {
  FOOTPRINT_INSTANCE_FLOATS,
  FOOTPRINT_VIEW_UNIFORMS_BYTES,
  NativeFootprintRenderer,
  QUAD_INDICES,
  isNativeWebGpuFootprintEnabled,
  packFootprintViewUniforms,
  type FootprintViewUniformsInput,
  type NativeWebGpuBindGroupResource,
  type NativeWebGpuCommandEncoderLike,
  type NativeWebGpuDeviceLike,
  type NativeWebGpuRenderPipelineLike,
  type NativeWebGpuTextureLike,
} from './footprint-native'

interface RecordedBufferWrite {
  readonly label: string
  readonly offset: number
  readonly bytes: Uint8Array
}

interface RecordedTextureWrite {
  readonly originX: number
  readonly originY: number
  readonly width: number
  readonly height: number
  readonly offset: number
  readonly bytesPerRow: number
}

interface RecordedIndirectDraw {
  readonly pipeline: string
  readonly indexFormat: string
  readonly indirectOffset: number
  readonly indirectArgs: readonly number[]
}

interface MockNativeGpuHarness {
  readonly device: NativeWebGpuDeviceLike
  readonly operations: string[]
  readonly createdShaders: string[]
  readonly bufferWrites: RecordedBufferWrite[]
  readonly textureWrites: RecordedTextureWrite[]
  readonly indirectDraws: RecordedIndirectDraw[]
  readonly activeBuffers: Set<WebGpuBufferLike>
  readonly activeTextures: Set<NativeWebGpuTextureLike>
  readonly getCreatedBufferCount: () => number
  readonly getDestroyedBufferCount: () => number
  readonly getMapAsyncCalls: () => number
}

function createMockNativeGpuHarness(): MockNativeGpuHarness {
  const operations: string[] = []
  const createdShaders: string[] = []
  const bufferWrites: RecordedBufferWrite[] = []
  const textureWrites: RecordedTextureWrite[] = []
  const indirectDraws: RecordedIndirectDraw[] = []
  const activeBuffers = new Set<WebGpuBufferLike>()
  const activeTextures = new Set<NativeWebGpuTextureLike>()
  const bufferData = new Map<WebGpuBufferLike, Uint8Array>()
  const bufferLabels = new Map<WebGpuBufferLike, string>()
  const pipelineLabels = new Map<NativeWebGpuRenderPipelineLike, string>()
  const bindGroupEntries = new Map<
    WebGpuBindGroupLike,
    readonly { readonly binding: number; readonly resource: NativeWebGpuBindGroupResource }[]
  >()

  let createdBufferCount = 0
  let destroyedBufferCount = 0
  let mapAsyncCalls = 0

  const device: NativeWebGpuDeviceLike = {
    queue: {
      writeBuffer(buffer, bufferOffset, data): void {
        const dst = bufferData.get(buffer)
        const src =
          data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        if (dst) {
          dst.set(src, bufferOffset)
        }
        bufferWrites.push({
          label: bufferLabels.get(buffer) ?? 'unnamed',
          offset: bufferOffset,
          bytes: src.slice(),
        })
      },
      writeTexture(destination, _data, dataLayout, size): void {
        textureWrites.push({
          originX: destination.origin?.x ?? 0,
          originY: destination.origin?.y ?? 0,
          width: size.width,
          height: size.height ?? 1,
          offset: dataLayout.offset ?? 0,
          bytesPerRow: dataLayout.bytesPerRow ?? 0,
        })
      },
      submit(): void {
        operations.push('queue:submit')
      },
    },
    createShaderModule(desc) {
      createdShaders.push(desc.label ?? 'unnamed')
      return { label: desc.label }
    },
    createComputePipeline(desc): WebGpuComputePipelineLike {
      return {
        getBindGroupLayout() {
          return { label: desc.label }
        },
      }
    },
    createRenderPipeline(desc): NativeWebGpuRenderPipelineLike {
      const pipeline: NativeWebGpuRenderPipelineLike = {
        getBindGroupLayout() {
          return { label: desc.label }
        },
      }
      pipelineLabels.set(pipeline, desc.label ?? 'unnamed')
      return pipeline
    },
    createBuffer(desc): WebGpuBufferLike {
      const backing = new Uint8Array(desc.size)
      createdBufferCount += 1
      const buf: WebGpuBufferLike = {
        size: desc.size,
        async mapAsync(): Promise<void> {
          mapAsyncCalls += 1
        },
        getMappedRange(offset = 0, byteLength = desc.size - offset): ArrayBuffer {
          return backing.buffer.slice(offset, offset + byteLength)
        },
        unmap(): void {
          // No-op in mock device
        },
        destroy(): void {
          if (activeBuffers.delete(buf)) {
            destroyedBufferCount += 1
          }
        },
      }
      activeBuffers.add(buf)
      bufferData.set(buf, backing)
      bufferLabels.set(buf, desc.label ?? 'unnamed')
      return buf
    },
    createTexture(desc): NativeWebGpuTextureLike {
      const tex: NativeWebGpuTextureLike = {
        createView() {
          return { label: `${desc.label ?? 'tex'}_view` }
        },
        destroy(): void {
          activeTextures.delete(tex)
        },
      }
      activeTextures.add(tex)
      return tex
    },
    createSampler(desc) {
      return { label: desc?.label }
    },
    createBindGroup(desc) {
      const bg: WebGpuBindGroupLike = { label: desc.label }
      bindGroupEntries.set(bg, desc.entries)
      return bg
    },
    createCommandEncoder(): NativeWebGpuCommandEncoderLike {
      let activeComputeBg: WebGpuBindGroupLike | null = null
      let activeRenderPipeline = ''
      let activeIndexFormat = ''

      return {
        beginComputePass(desc) {
          const passLabel = desc?.label ?? 'compute'
          operations.push(`compute:${passLabel}`)
          return {
            setPipeline(): void {
              // No-op in mock
            },
            setBindGroup(_index, bg): void {
              activeComputeBg = bg
            },
            dispatchWorkgroups(): void {
              operations.push(`dispatch:${passLabel}`)
              const entries = activeComputeBg ? bindGroupEntries.get(activeComputeBg) : undefined
              if (!entries || passLabel !== 'footprint_cull_pass') return
              const bufAt = (slot: number): Uint8Array => {
                const res = entries[slot].resource as { readonly buffer: WebGpuBufferLike }
                return bufferData.get(res.buffer)!
              }
              const u = new DataView(bufAt(0).buffer)
              const src = new Float32Array(bufAt(1).buffer)
              const res = cullFootprintInstancesCpu(src, {
                instanceCount: u.getUint32(0, true),
                maxVisible: u.getUint32(4, true),
                minBar: u.getFloat32(8, true),
                maxBar: u.getFloat32(12, true),
                minPriceRel: u.getFloat32(16, true),
                maxPriceRel: u.getFloat32(20, true),
                minAlpha: u.getFloat32(24, true),
                minRatio: u.getFloat32(28, true),
              })
              bufAt(2).set(new Uint8Array(res.visibleInstances.buffer))
              bufAt(3).set(new Uint8Array(new Uint32Array([6, res.visibleCount, 0, 0, 0]).buffer))
            },
            end(): void {
              operations.push(`compute_end:${passLabel}`)
            },
          }
        },
        beginRenderPass(desc) {
          operations.push(`render:${desc.label ?? 'render'}`)
          return {
            setPipeline(pipeline): void {
              activeRenderPipeline = pipelineLabels.get(pipeline) ?? 'unnamed'
              operations.push(`render_pipeline:${activeRenderPipeline}`)
            },
            setBindGroup(): void {
              // Tracked implicitly via pipeline
            },
            setIndexBuffer(_buffer, indexFormat): void {
              activeIndexFormat = indexFormat
              operations.push(`render_index:${indexFormat}`)
            },
            drawIndexedIndirect(indirectBuffer, indirectOffset): void {
              const raw = bufferData.get(indirectBuffer)!
              const args = Array.from(new Uint32Array(raw.buffer, indirectOffset, DRAW_INDIRECT_BYTES / 4))
              indirectDraws.push({
                pipeline: activeRenderPipeline,
                indexFormat: activeIndexFormat,
                indirectOffset,
                indirectArgs: args,
              })
              operations.push(`render_draw_indirect:${activeRenderPipeline}`)
            },
            end(): void {
              operations.push('render_end')
            },
          }
        },
        copyBufferToBuffer(): void {
          // Unused in zero-readback path
        },
        finish(): unknown {
          return {}
        },
      }
    },
  }

  return {
    device,
    operations,
    createdShaders,
    bufferWrites,
    textureWrites,
    indirectDraws,
    activeBuffers,
    activeTextures,
    getCreatedBufferCount: () => createdBufferCount,
    getDestroyedBufferCount: () => destroyedBufferCount,
    getMapAsyncCalls: () => mapAsyncCalls,
  }
}

function sampleView(overrides: Partial<FootprintViewUniformsInput> = {}): FootprintViewUniformsInput {
  return {
    width: 1280,
    height: 720,
    dpr: 2,
    x0: 100,
    spacing: 48,
    barWidth: 40,
    y0: 360,
    dy: -10,
    scale: 20,
    line: 2,
    glyphRow: 3,
    glyphSize: 22,
    glyphGap: 6,
    glyphInset: 8,
    cellWidth: 18,
    cellHeight: 28,
    pad: 2,
    atlasWidth: 512,
    atlasHeight: 256,
    halfRows: 6,
    ...overrides,
  }
}

describe('FootprintViewUniforms & feature flag', () => {
  it('packs exact 80-byte 16B-aligned uniforms and clamps non-finite/zero denominators', () => {
    const packed = packFootprintViewUniforms(sampleView())
    expect(packed.byteLength).toBe(FOOTPRINT_VIEW_UNIFORMS_BYTES)
    expect(packed.byteLength).toBe(80)
    expect(packed.byteLength % 16).toBe(0)

    const dv = new DataView(packed)
    expect(dv.getFloat32(0, true)).toBe(1280)
    expect(dv.getFloat32(4, true)).toBe(720)
    expect(dv.getFloat32(8, true)).toBe(2)
    expect(dv.getFloat32(12, true)).toBe(100)
    expect(dv.getFloat32(16, true)).toBe(48)
    expect(dv.getFloat32(20, true)).toBe(40)
    expect(dv.getFloat32(24, true)).toBe(360)
    expect(dv.getFloat32(28, true)).toBe(-10)
    expect(dv.getFloat32(32, true)).toBe(20)
    expect(dv.getFloat32(36, true)).toBe(2)
    expect(dv.getFloat32(40, true)).toBe(3)
    expect(dv.getFloat32(44, true)).toBe(22)
    expect(dv.getFloat32(48, true)).toBe(6)
    expect(dv.getFloat32(52, true)).toBe(8)
    expect(dv.getFloat32(56, true)).toBe(18)
    expect(dv.getFloat32(60, true)).toBe(28)
    expect(dv.getFloat32(64, true)).toBe(2)
    expect(dv.getFloat32(68, true)).toBe(512)
    expect(dv.getFloat32(72, true)).toBe(256)
    expect(dv.getFloat32(76, true)).toBe(6)

    const clamped = packFootprintViewUniforms(
      sampleView({
        width: 0,
        height: Number.NaN,
        dpr: -2,
        x0: Number.POSITIVE_INFINITY,
        atlasWidth: 0,
        atlasHeight: -10,
        cellWidth: Number.NaN,
        cellHeight: 0,
        halfRows: 0,
      }),
    )
    const cdv = new DataView(clamped)
    for (let off = 0; off < FOOTPRINT_VIEW_UNIFORMS_BYTES; off += 4) {
      expect(Number.isFinite(cdv.getFloat32(off, true))).toBe(true)
    }
    expect(cdv.getFloat32(0, true)).toBe(1)
    expect(cdv.getFloat32(4, true)).toBe(1)
    expect(cdv.getFloat32(8, true)).toBe(1)
    expect(cdv.getFloat32(12, true)).toBe(0)
    expect(cdv.getFloat32(56, true)).toBe(1)
    expect(cdv.getFloat32(60, true)).toBe(1)
    expect(cdv.getFloat32(68, true)).toBe(1)
    expect(cdv.getFloat32(72, true)).toBe(1)
    expect(cdv.getFloat32(76, true)).toBe(1)
  })

  it('defaults isNativeWebGpuFootprintEnabled() to false and honors explicit true toggle', () => {
    const g = globalThis as { katanaFootprintNativeWebGpu?: boolean }
    const prev = g.katanaFootprintNativeWebGpu
    try {
      delete g.katanaFootprintNativeWebGpu
      expect(isNativeWebGpuFootprintEnabled()).toBe(false)
      g.katanaFootprintNativeWebGpu = false
      expect(isNativeWebGpuFootprintEnabled()).toBe(false)
      g.katanaFootprintNativeWebGpu = true
      expect(isNativeWebGpuFootprintEnabled()).toBe(true)
    } finally {
      if (prev === undefined) delete g.katanaFootprintNativeWebGpu
      else g.katanaFootprintNativeWebGpu = prev
    }
  })
})

describe('NativeFootprintRenderer single-device compute -> drawIndexedIndirect pipeline', () => {
  it('orders compute cull before drawIndexedIndirect with zero mapAsync and negative glyph offsets', async () => {
    const harness = createMockNativeGpuHarness()
    const renderer = await NativeFootprintRenderer.create({
      device: harness.device,
      initialCapacity: 8,
    })

    expect(harness.createdShaders).toContain('footprint_cull.wgsl')
    expect(harness.createdShaders).toContain('footprint_render.wgsl')
    const quadWrite = harness.bufferWrites.find((w) => w.label === 'footprint_quad_indices')
    expect(quadWrite).toBeDefined()
    expect(Array.from(new Uint16Array(quadWrite!.bytes.buffer))).toEqual(Array.from(QUAD_INDICES))

    // 2 cells: bar 1 visible, bar 99 out of frustum.
    const cells = new Float32Array(2 * FOOTPRINT_INSTANCE_FLOATS)
    cells.set([1, 10, 8, 0, 0, 0, 1, 1, 0.2, 0.8, 0.3, 0.9, 10, 0, 0, 0], 0)
    cells.set([99, 10, 8, 0, 0, 0, 1, 1, 0.2, 0.8, 0.3, 0.9, 10, 0, 0, 0], FOOTPRINT_INSTANCE_FLOATS)

    // 2 glyphs on bar 1 with negative horizontal em offset (right-aligned label, g1.z = -1.5).
    const glyphs = new Float32Array(2 * FOOTPRINT_INSTANCE_FLOATS)
    glyphs.set([1, 10, 8, 2, 0, -1, -1.5, 0, 1, 1, 1, 1, 10, 0, 0, 0], 0)
    glyphs.set([1, 10, 8, 5, 1, 0, -0.75, 1, 1, 1, 1, 1, 10, 0, 0, 0], FOOTPRINT_INSTANCE_FLOATS)

    renderer.uploadCells(cells)
    renderer.uploadGlyphs(glyphs)

    const stats = renderer.renderFrame({
      colorTarget: { label: 'swapchain_view' },
      view: sampleView(),
      cull: { minBar: 0, maxBar: 10, minPriceRel: 0, maxPriceRel: 20, minAlpha: 0, minRatio: 0 },
    })

    expect(stats).toEqual({
      cellsDispatched: true,
      glyphsDispatched: true,
      drewCells: true,
      drewGlyphs: true,
    })
    expect(harness.getMapAsyncCalls()).toBe(0)

    // Compute passes strictly precede render pass and drawIndexedIndirect calls.
    const firstComputeIdx = harness.operations.indexOf('dispatch:footprint_cull_pass')
    const renderStartIdx = harness.operations.indexOf('render:footprint_native_render_pass')
    const cellDrawIdx = harness.operations.indexOf('render_draw_indirect:footprint_cell_pipeline')
    const glyphDrawIdx = harness.operations.indexOf('render_draw_indirect:footprint_glyph_pipeline')
    expect(firstComputeIdx).toBeGreaterThanOrEqual(0)
    expect(renderStartIdx).toBeGreaterThan(firstComputeIdx)
    expect(cellDrawIdx).toBeGreaterThan(renderStartIdx)
    expect(glyphDrawIdx).toBeGreaterThan(cellDrawIdx)

    // Indirect draw counts match culled counts (1 visible cell, 2 visible glyphs despite negative em offsets).
    expect(harness.indirectDraws).toHaveLength(2)
    expect(harness.indirectDraws[0]).toEqual({
      pipeline: 'footprint_cell_pipeline',
      indexFormat: 'uint16',
      indirectOffset: 0,
      indirectArgs: [6, 1, 0, 0, 0],
    })
    expect(harness.indirectDraws[1]).toEqual({
      pipeline: 'footprint_glyph_pipeline',
      indexFormat: 'uint16',
      indirectOffset: 0,
      indirectArgs: [6, 2, 0, 0, 0],
    })

    renderer.dispose()
    expect(renderer.isDisposed).toBe(true)
    expect(harness.activeBuffers.size).toBe(0)
    expect(harness.activeTextures.size).toBe(0)
    expect(harness.getDestroyedBufferCount()).toBe(harness.getCreatedBufferCount())
  })

  it('reallocates buffers on growth, supports dirty-rect atlas upload, and disposes cleanly', async () => {
    const harness = createMockNativeGpuHarness()
    const renderer = await NativeFootprintRenderer.create({
      device: harness.device,
      initialCapacity: 4,
    })
    expect(renderer.getCellCapacity()).toBe(4)

    // Exceed initial capacity -> destroys old src/dst pair and grows buffer capacity.
    const beforeDestroyed = harness.getDestroyedBufferCount()
    const grownCells = new Float32Array(12 * FOOTPRINT_INSTANCE_FLOATS)
    renderer.uploadCells(grownCells)
    expect(renderer.getCellCapacity()).toBeGreaterThanOrEqual(12)
    expect(renderer.getCellCount()).toBe(12)
    expect(harness.getDestroyedBufferCount()).toBe(beforeDestroyed + 2)

    // Full atlas resize then incremental dirty-rect upload.
    const atlasPixels = new Uint8Array(64 * 32 * 4).fill(255)
    renderer.uploadAtlas(atlasPixels, 64, 32)
    expect(renderer.getAtlasSize()).toEqual([64, 32])
    expect(harness.activeTextures.size).toBe(1)

    renderer.uploadAtlas(atlasPixels, 64, 32, { x: 4, y: 8, width: 12, height: 10 })
    const lastTexWrite = harness.textureWrites[harness.textureWrites.length - 1]
    expect(lastTexWrite).toEqual({
      originX: 4,
      originY: 8,
      width: 12,
      height: 10,
      offset: 8 * 64 * 4 + 4 * 4,
      bytesPerRow: 64 * 4,
    })

    // Idempotent dispose releases all remaining GPU buffers & textures.
    renderer.dispose()
    renderer.dispose()
    expect(harness.activeBuffers.size).toBe(0)
    expect(harness.activeTextures.size).toBe(0)
    expect(harness.getMapAsyncCalls()).toBe(0)
  })
})
