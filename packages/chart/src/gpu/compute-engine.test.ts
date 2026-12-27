// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { INSTANCE_FLOATS } from './footprint-layer'
import {
  CLUSTER_SCAN_PARAMS_BYTES,
  CLUSTER_ZONE_BIT,
  DRAW_INDIRECT_BYTES,
  FOOTPRINT_CELL_BYTES,
  FOOTPRINT_CULL_PARAMS_BYTES,
  HEATMAP_PARAMS_BYTES,
  NORMALIZED_CELL_FLOATS,
  WebGpuComputeEngine,
  cullFootprintInstancesCpu,
  normalizeHeatmapTileCpu,
  packClusterScanParams,
  packFootprintCells,
  packFootprintCullParams,
  packHeatmapParams,
  scanClustersCpu,
  type FootprintCellInput,
  type WebGpuBindGroupLike,
  type WebGpuBufferLike,
  type WebGpuCommandEncoderLike,
  type WebGpuComputePipelineLike,
  type WebGpuDeviceLike,
} from './compute-engine'
import {
  CLUSTER_SCAN_WGSL,
  FOOTPRINT_CULL_WGSL,
  HEATMAP_NORMALIZE_WGSL,
} from './shaders/wgsl-sources'

interface RecordedDispatch {
  readonly label: string
  readonly x: number
  readonly y: number
  readonly z: number
}

interface MockGpuHarness {
  readonly device: WebGpuDeviceLike
  readonly dispatches: RecordedDispatch[]
  readonly createdShaders: string[]
  readonly destroyedBuffers: number
}

function createMockGpuHarness(): MockGpuHarness {
  const dispatches: RecordedDispatch[] = []
  const createdShaders: string[] = []
  let destroyedBuffers = 0

  const buffers = new Map<WebGpuBufferLike, Uint8Array>()

  const makeBuffer = (size: number): WebGpuBufferLike => {
    const backing = new Uint8Array(size)
    const buf: WebGpuBufferLike = {
      size,
      async mapAsync(): Promise<void> {
        // Immediate map in mock device
      },
      getMappedRange(offset = 0, byteLength = size - offset): ArrayBuffer {
        return backing.buffer.slice(offset, offset + byteLength)
      },
      unmap(): void {
        // No-op in mock device
      },
      destroy(): void {
        destroyedBuffers += 1
      },
    }
    buffers.set(buf, backing)
    return buf
  }

  let currentLabel = ''
  const bindGroupEntries = new Map<WebGpuBindGroupLike, readonly { readonly binding: number; readonly resource: { readonly buffer: WebGpuBufferLike } }[]>()

  const device: WebGpuDeviceLike = {
    queue: {
      writeBuffer(buffer, bufferOffset, data): void {
        const dst = buffers.get(buffer)
        if (!dst) return
        const src =
          data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        dst.set(src, bufferOffset)
      },
      submit(): void {
        // Commands execute eagerly during pass/copy recording in mock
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
    createBuffer(desc) {
      return makeBuffer(desc.size)
    },
    createBindGroup(desc) {
      const bg: WebGpuBindGroupLike = { label: desc.label }
      bindGroupEntries.set(bg, desc.entries)
      return bg
    },
    createCommandEncoder(): WebGpuCommandEncoderLike {
      let activeBindGroup: WebGpuBindGroupLike | null = null
      return {
        beginComputePass(desc) {
          currentLabel = desc?.label ?? ''
          return {
            setPipeline(): void {
              // No-op in mock
            },
            setBindGroup(_index, bg): void {
              activeBindGroup = bg
            },
            dispatchWorkgroups(x, y = 1, z = 1): void {
              dispatches.push({ label: currentLabel, x, y, z })
              const entries = activeBindGroup ? bindGroupEntries.get(activeBindGroup) : undefined
              if (!entries) return
              // Execute CPU oracle inside mock compute pass to verify end-to-end buffer plumbing.
              if (currentLabel === 'heatmap_normalize_pass') {
                const u = new DataView(buffers.get(entries[0].resource.buffer)!.buffer)
                const raw = new Float32Array(buffers.get(entries[1].resource.buffer)!.buffer)
                const out = normalizeHeatmapTileCpu(raw, {
                  width: u.getUint32(0, true),
                  height: u.getUint32(4, true),
                  minAmount: u.getFloat32(8, true),
                  maxAmount: u.getFloat32(12, true),
                  gamma: u.getFloat32(16, true),
                  useLog: u.getUint32(20, true) !== 0,
                  heightScale: u.getFloat32(24, true),
                  unwrittenSentinel: u.getFloat32(28, true),
                })
                buffers.get(entries[2].resource.buffer)!.set(new Uint8Array(out.buffer))
              } else if (currentLabel === 'cluster_scan_pass') {
                const u = new DataView(buffers.get(entries[0].resource.buffer)!.buffer)
                const cells = buffers.get(entries[1].resource.buffer)!.buffer
                const res = scanClustersCpu(cells, {
                  cellCount: u.getUint32(0, true),
                  maxMatches: u.getUint32(4, true),
                  minVolume: u.getFloat32(8, true),
                  maxVolume: u.getFloat32(12, true),
                  minAbsDelta: u.getFloat32(16, true),
                  deltaSign: u.getInt32(20, true) as -1 | 0 | 1,
                  minImbalancePct: u.getFloat32(24, true),
                  minTrades: u.getUint32(28, true),
                  requiredZoneMask: u.getUint32(32, true),
                })
                buffers.get(entries[2].resource.buffer)!.set(new Uint8Array(res.matchIndices.buffer))
                const cnt = new Uint32Array([res.totalMatches, res.overflowCount])
                buffers.get(entries[3].resource.buffer)!.set(new Uint8Array(cnt.buffer))
              } else if (currentLabel === 'footprint_cull_pass') {
                const u = new DataView(buffers.get(entries[0].resource.buffer)!.buffer)
                const src = new Float32Array(buffers.get(entries[1].resource.buffer)!.buffer)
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
                buffers.get(entries[2].resource.buffer)!.set(new Uint8Array(res.visibleInstances.buffer))
                const ind = new Uint32Array([6, res.visibleCount, 0, 0, 0])
                buffers.get(entries[3].resource.buffer)!.set(new Uint8Array(ind.buffer))
              }
            },
            end(): void {
              // No-op in mock
            },
          }
        },
        copyBufferToBuffer(src, srcOff, dst, dstOff, size): void {
          const s = buffers.get(src)
          const d = buffers.get(dst)
          if (!s || !d) return
          d.set(s.subarray(srcOff, srcOff + size), dstOff)
        },
        finish(): unknown {
          return {}
        },
      }
    },
  }

  return {
    device,
    dispatches,
    createdShaders,
    get destroyedBuffers(): number {
      return destroyedBuffers
    },
  }
}

describe('WGSL shader sources & uniform packing contracts', () => {
  it('matches standalone .wgsl files byte-for-byte', () => {
    const dir = join(import.meta.dirname, 'shaders')
    expect(HEATMAP_NORMALIZE_WGSL).toBe(readFileSync(join(dir, 'heatmap_normalize.wgsl'), 'utf8'))
    expect(CLUSTER_SCAN_WGSL).toBe(readFileSync(join(dir, 'cluster_scan.wgsl'), 'utf8'))
    expect(FOOTPRINT_CULL_WGSL).toBe(readFileSync(join(dir, 'footprint_cull.wgsl'), 'utf8'))
  })

  it('packs 16-byte aligned uniform structs for all three compute shaders', () => {
    const heat = packHeatmapParams({ minAmount: 5, maxAmount: 105, gamma: 0.75, useLog: true, heightScale: 20 })
    const cluster = packClusterScanParams({ cellCount: 512, maxMatches: 64, minVolume: 100, deltaSign: 1 })
    const cull = packFootprintCullParams({
      instanceCount: 1000,
      maxVisible: 256,
      minBar: 10,
      maxBar: 50,
      minPriceRel: -20,
      maxPriceRel: 20,
    })

    expect(heat.byteLength).toBe(HEATMAP_PARAMS_BYTES)
    expect(heat.byteLength % 16).toBe(0)
    expect(cluster.byteLength).toBe(CLUSTER_SCAN_PARAMS_BYTES)
    expect(cluster.byteLength % 16).toBe(0)
    expect(cull.byteLength).toBe(FOOTPRINT_CULL_PARAMS_BYTES)
    expect(cull.byteLength % 16).toBe(0)
    expect(DRAW_INDIRECT_BYTES).toBe(20)
    expect(FOOTPRINT_CELL_BYTES).toBe(32)
  })
})

describe('WebGpuComputeEngine mock GPU & CPU fallback parity', () => {
  it('normalizes heatmap tile, computes t^2 height and unit normals, and dispatches ceil(W/16)xceil(H/16)', async () => {
    const harness = createMockGpuHarness()
    const engine = await WebGpuComputeEngine.create({ device: harness.device })
    expect(engine.getBackend()).toBe('webgpu')
    expect(harness.createdShaders).toEqual([
      'heatmap_normalize.wgsl',
      'cluster_scan.wgsl',
      'footprint_cull.wgsl',
    ])

    const width = 4
    const height = 4
    const tile = new Float32Array(width * height).fill(-1)
    tile[5] = 50
    tile[6] = 100
    tile[9] = 10

    const params = { width, height, minAmount: 0, maxAmount: 100, gamma: 1.0, useLog: false, heightScale: 10 }
    const gpuOut = await engine.normalizeHeatmapTile(tile, params)
    const cpuOut = normalizeHeatmapTileCpu(tile, params)

    expect(gpuOut.length).toBe(width * height * NORMALIZED_CELL_FLOATS)
    expect(Array.from(gpuOut)).toEqual(Array.from(cpuOut))
    // Unwritten cell (0,0) preserves -1 sentinel
    expect(gpuOut[0]).toBe(-1)
    // Cell (1,1) = index 5 has amount 50 -> t = 0.5, height = 0.25 * 10 = 2.5
    expect(gpuOut[5 * 4 + 0]).toBeCloseTo(0.5, 5)
    expect(gpuOut[5 * 4 + 1]).toBeCloseTo(2.5, 5)
    // Cell (2,1) = index 6 has amount 100 -> t = 1.0, height = 10.0
    expect(gpuOut[6 * 4 + 0]).toBeCloseTo(1.0, 5)
    expect(gpuOut[6 * 4 + 1]).toBeCloseTo(10.0, 5)

    expect(harness.dispatches[0]).toEqual({ label: 'heatmap_normalize_pass', x: 1, y: 1, z: 1 })
    engine.dispose()
  })

  it('filters footprint clusters with volume, delta sign, imbalance ratio, and zone mask', async () => {
    const harness = createMockGpuHarness()
    const engine = await WebGpuComputeEngine.create({ device: harness.device })

    const cells: readonly FootprintCellInput[] = [
      {
        barIndex: 0,
        priceTick: 1000,
        buyVol: 400,
        sellVol: 50,
        totalVol: 450,
        delta: 350,
        trades: 42,
        zoneMask: CLUSTER_ZONE_BIT.BODY | CLUSTER_ZONE_BIT.DIAGONAL_BUY_IMBALANCE,
      },
      {
        barIndex: 0,
        priceTick: 1001,
        buyVol: 20,
        sellVol: 180,
        totalVol: 200,
        delta: -160,
        trades: 18,
        zoneMask: CLUSTER_ZONE_BIT.UPPER_WICK,
      },
      {
        barIndex: 1,
        priceTick: 1002,
        buyVol: 120,
        sellVol: 110,
        totalVol: 230,
        delta: 10,
        trades: 15,
        zoneMask: CLUSTER_ZONE_BIT.BODY,
      },
    ]

    const packed = packFootprintCells(cells)
    const result = await engine.scanClusters(packed, {
      cellCount: cells.length,
      maxMatches: 16,
      minVolume: 200,
      minAbsDelta: 100,
      deltaSign: 1,
      minImbalancePct: 300,
      minTrades: 20,
      requiredZoneMask: CLUSTER_ZONE_BIT.BODY,
    })

    expect(result.backend).toBe('webgpu')
    expect(result.totalMatches).toBe(1)
    expect(result.overflowCount).toBe(0)
    expect(Array.from(result.matchIndices)).toEqual([0])
    engine.dispose()
  })

  it('culls 16-float footprint instances by bar range, relative price window, and alpha/ratio', async () => {
    const harness = createMockGpuHarness()
    const engine = await WebGpuComputeEngine.create({ device: harness.device })

    const instances = new Float32Array(3 * INSTANCE_FLOATS)
    // Instance 0: inside viewport
    instances[0] = 12
    instances[1] = 5
    instances[2] = 4
    instances[6] = 0.8
    instances[11] = 0.9
    // Instance 1: outside bar range
    instances[INSTANCE_FLOATS + 0] = 80
    instances[INSTANCE_FLOATS + 1] = 5
    instances[INSTANCE_FLOATS + 2] = 4
    instances[INSTANCE_FLOATS + 6] = 0.8
    instances[INSTANCE_FLOATS + 11] = 0.9
    // Instance 2: inside bar range, invisible alpha
    instances[2 * INSTANCE_FLOATS + 0] = 15
    instances[2 * INSTANCE_FLOATS + 1] = 5
    instances[2 * INSTANCE_FLOATS + 2] = 4
    instances[2 * INSTANCE_FLOATS + 6] = 0.8
    instances[2 * INSTANCE_FLOATS + 11] = 0.0

    const res = await engine.cullFootprintInstances(instances, {
      instanceCount: 3,
      maxVisible: 8,
      minBar: 10,
      maxBar: 20,
      minPriceRel: 0,
      maxPriceRel: 10,
      minAlpha: 0.01,
      minRatio: 0.1,
    })

    expect(res.backend).toBe('webgpu')
    expect(res.visibleCount).toBe(1)
    expect(res.visibleInstances.length).toBe(INSTANCE_FLOATS)
    expect(res.visibleInstances[0]).toBe(12)
    expect(harness.destroyedBuffers).toBeGreaterThan(0)
    engine.dispose()
  })

  it('falls back transparently to CPU when WebGPU is absent in Node', async () => {
    const engine = await WebGpuComputeEngine.create()
    expect(engine.getBackend()).toBe('cpu')
    const out = await engine.normalizeHeatmapTile(new Float32Array([0, 50, 100, -1]), {
      width: 2,
      height: 2,
      minAmount: 0,
      maxAmount: 100,
    })
    expect(out[0]).toBeCloseTo(0, 5)
    expect(out[4]).toBeCloseTo(0.5, 5)
    expect(out[8]).toBeCloseTo(1.0, 5)
    expect(out[12]).toBe(-1)
    engine.dispose()
  })
})
