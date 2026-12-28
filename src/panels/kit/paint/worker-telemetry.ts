// SPDX-License-Identifier: AGPL-3.0-only
// Zero-allocation fixed-capacity ring histogram for end-to-end Worker/Rust/WebGPU stage latency.

export type TelemetryStage = 'ingest' | 'wasm' | 'transfer' | 'gpu'

export interface StageLatencyStats {
  readonly count: number
  readonly p50Ms: number
  readonly p95Ms: number
  readonly p99Ms: number
  readonly maxMs: number
}

export type WorkerLatencySnapshot = Readonly<Record<TelemetryStage, StageLatencyStats>>

const STAGES: readonly TelemetryStage[] = ['ingest', 'wasm', 'transfer', 'gpu']
const DEFAULT_CAPACITY = 1024

interface StageRing {
  readonly samples: Float64Array
  cursor: number
  filled: number
}

function percentileFromSorted(sorted: Float64Array, length: number, pct: number): number {
  if (length === 0) return 0
  const idx = Math.min(length - 1, Math.floor((pct / 100) * length))
  return sorted[idx] ?? 0
}

export class WorkerLatencyTracker {
  private readonly capacity: number
  private readonly rings: Readonly<Record<TelemetryStage, StageRing>>
  private traceCounter = 0

  constructor(capacity = DEFAULT_CAPACITY) {
    this.capacity = Math.max(16, capacity)
    this.rings = {
      ingest: { samples: new Float64Array(this.capacity), cursor: 0, filled: 0 },
      wasm: { samples: new Float64Array(this.capacity), cursor: 0, filled: 0 },
      transfer: { samples: new Float64Array(this.capacity), cursor: 0, filled: 0 },
      gpu: { samples: new Float64Array(this.capacity), cursor: 0, filled: 0 },
    }
  }

  nextTraceId(): number {
    this.traceCounter = (this.traceCounter + 1) >>> 0
    return this.traceCounter
  }

  /** Records one stage duration in milliseconds with zero heap allocations. */
  record(stage: TelemetryStage, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return
    const ring = this.rings[stage]
    ring.samples[ring.cursor] = durationMs
    ring.cursor = (ring.cursor + 1) % this.capacity
    if (ring.filled < this.capacity) {
      ring.filled += 1
    }
  }

  snapshot(reset = false): WorkerLatencySnapshot {
    const out = {} as Record<TelemetryStage, StageLatencyStats>
    for (const stage of STAGES) {
      const ring = this.rings[stage]
      const n = ring.filled
      if (n === 0) {
        out[stage] = { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 }
      } else {
        const sorted = ring.samples.slice(0, n)
        sorted.sort()
        out[stage] = {
          count: n,
          p50Ms: percentileFromSorted(sorted, n, 50),
          p95Ms: percentileFromSorted(sorted, n, 95),
          p99Ms: percentileFromSorted(sorted, n, 99),
          maxMs: sorted[n - 1] ?? 0,
        }
      }
      if (reset) {
        ring.cursor = 0
        ring.filled = 0
      }
    }
    return out
  }
}
