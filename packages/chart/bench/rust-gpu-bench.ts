// SPDX-License-Identifier: AGPL-3.0-only
// Reproducible local benchmark harness for KATANAview Rust WASM / NAPI + WebGPU Compute workloads.
// Run locally via: pnpm exec tsx packages/chart/bench/rust-gpu-bench.ts

import { performance } from 'node:perf_hooks'
import { INSTANCE_FLOATS } from '../src/gpu/footprint-layer'
import {
  CLUSTER_ZONE_BIT,
  WebGpuComputeEngine,
  packFootprintCells,
  type FootprintCellInput,
} from '../src/gpu/compute-engine'
import { HEAT_ROWS, HEAT_TILE_COLUMNS } from '../src/model/heat-grid'

interface BenchRow {
  readonly workload: string
  readonly backend: string
  readonly items: number
  readonly medianMs: number
  readonly p99Ms: number
  readonly throughputPerSec: number
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}

async function measure(
  workload: string,
  backend: string,
  items: number,
  iterations: number,
  fn: () => Promise<void> | void,
): Promise<BenchRow> {
  // Warmup
  await fn()
  const samples: number[] = []
  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now()
    await fn()
    samples.push(performance.now() - t0)
  }
  samples.sort((a, b) => a - b)
  const medianMs = percentile(samples, 50)
  const p99Ms = percentile(samples, 99)
  const throughputPerSec = medianMs > 0 ? Math.round((items / medianMs) * 1000) : 0
  return { workload, backend, items, medianMs, p99Ms, throughputPerSec }
}

function makeSyntheticTile(): Float32Array {
  const tile = new Float32Array(HEAT_TILE_COLUMNS * HEAT_ROWS)
  for (let i = 0; i < tile.length; i += 1) {
    tile[i] = i % 17 === 0 ? -1 : ((i * 7919) % 500) + 1
  }
  return tile
}

function makeSyntheticCells(count: number): ArrayBuffer {
  const cells: FootprintCellInput[] = []
  for (let i = 0; i < count; i += 1) {
    const buy = ((i * 37) % 400) + 1
    const sell = ((i * 53) % 400) + 1
    cells.push({
      barIndex: Math.floor(i / 40),
      priceTick: 10_000 + (i % 40),
      buyVol: buy,
      sellVol: sell,
      totalVol: buy + sell,
      delta: buy - sell,
      trades: (i % 60) + 1,
      zoneMask: i % 3 === 0 ? CLUSTER_ZONE_BIT.BODY : CLUSTER_ZONE_BIT.UPPER_WICK,
    })
  }
  return packFootprintCells(cells)
}

function makeSyntheticInstances(count: number): Float32Array {
  const arr = new Float32Array(count * INSTANCE_FLOATS)
  for (let i = 0; i < count; i += 1) {
    const off = i * INSTANCE_FLOATS
    arr[off + 0] = Math.floor(i / 40)
    arr[off + 1] = (i % 40) + 1
    arr[off + 2] = i % 40
    arr[off + 6] = 0.25 + ((i % 75) / 100)
    arr[off + 11] = 0.85
  }
  return arr
}

export async function runRustGpuBench(): Promise<readonly BenchRow[]> {
  const engine = await WebGpuComputeEngine.create()
  const backend = engine.getBackend()
  const tile = makeSyntheticTile()
  const cellCount = 80_000
  const cellsBuf = makeSyntheticCells(cellCount)
  const instCount = 80_000
  const instances = makeSyntheticInstances(instCount)

  const rows: BenchRow[] = []

  rows.push(
    await measure('heatmap_normalize (128x256 tile)', backend, tile.length, 15, async () => {
      await engine.normalizeHeatmapTile(tile, {
        minAmount: 10,
        maxAmount: 450,
        gamma: 0.8,
        useLog: true,
        heightScale: 120,
      })
    }),
  )

  rows.push(
    await measure('cluster_scan (80k footprint cells)', backend, cellCount, 15, async () => {
      await engine.scanClusters(cellsBuf, {
        cellCount,
        maxMatches: 4096,
        minVolume: 300,
        minAbsDelta: 150,
        minImbalancePct: 250,
        requiredZoneMask: CLUSTER_ZONE_BIT.BODY,
      })
    }),
  )

  rows.push(
    await measure('footprint_cull (80k x 16-float instances)', backend, instCount, 15, async () => {
      await engine.cullFootprintInstances(instances, {
        instanceCount: instCount,
        maxVisible: 16_384,
        minBar: 200,
        maxBar: 500,
        minPriceRel: 5,
        maxPriceRel: 35,
        minAlpha: 0.05,
        minRatio: 0.1,
      })
    }),
  )

  engine.dispose()
  return rows
}

const isDirectEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('rust-gpu-bench.ts')

if (isDirectEntry) {
  void runRustGpuBench().then((rows) => {
    console.table(
      rows.map((r) => ({
        workload: r.workload,
        backend: r.backend,
        items: r.items,
        median_ms: Number(r.medianMs.toFixed(3)),
        p99_ms: Number(r.p99Ms.toFixed(3)),
        items_per_sec: r.throughputPerSec,
      })),
    )
  })
}
