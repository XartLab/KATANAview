// SPDX-License-Identifier: AGPL-3.0-only
// Unified Worker acceleration bridge connecting zero-copy SharedArrayBuffer/Transferable rings,
// latency telemetry, and opt-in WebGPU backend configuration for flow-worker and paint-worker.

import type { StageBackend } from '@katanaview/chart/gpu'
import { ZeroCopyChannel, type TransferPoster, type TransferableFrameEnvelope } from './zero-copy-ring.ts'
import { WorkerLatencyTracker, type WorkerLatencySnapshot } from './worker-telemetry.ts'

export type WorkerAccelControlMessage =
  | { readonly type: 'attach-ring'; readonly buffer: SharedArrayBuffer }
  | { readonly type: 'accel-config'; readonly gpuBackend: StageBackend }
  | { readonly type: 'telemetry-query'; readonly reset?: boolean }

export interface WorkerTelemetryResponse {
  readonly type: 'telemetry-snapshot'
  readonly worker: 'flow' | 'paint'
  readonly transportMode: 'sab-ring' | 'transferable' | 'noop'
  readonly gpuBackend: StageBackend
  readonly snapshot: WorkerLatencySnapshot
}

export type WorkerAccelOutbound = TransferableFrameEnvelope | WorkerTelemetryResponse

export class WorkerAccelBridge {
  readonly worker: 'flow' | 'paint'
  readonly channel: ZeroCopyChannel
  readonly telemetry: WorkerLatencyTracker
  private gpuBackend: StageBackend = 'webgl2'
  private readonly postTelemetry: (msg: WorkerTelemetryResponse) => void

  constructor(
    worker: 'flow' | 'paint',
    postTransfer: TransferPoster,
    postTelemetry: (msg: WorkerTelemetryResponse) => void,
  ) {
    this.worker = worker
    this.channel = new ZeroCopyChannel(null, postTransfer)
    this.telemetry = new WorkerLatencyTracker()
    this.postTelemetry = postTelemetry
  }

  getGpuBackend(): StageBackend {
    return this.gpuBackend
  }

  /** Handles control messages; returns true when consumed so workers fall through cleanly otherwise. */
  handleControl(data: unknown): data is WorkerAccelControlMessage {
    if (typeof data !== 'object' || data === null || !('type' in data)) {
      return false
    }
    const msg = data as { readonly type: unknown }
    if (msg.type === 'attach-ring' && 'buffer' in data) {
      const buf = (data as { readonly buffer: unknown }).buffer
      if (typeof SharedArrayBuffer !== 'undefined' && buf instanceof SharedArrayBuffer) {
        this.channel.attachRing(buf)
      }
      return true
    }
    if (msg.type === 'accel-config' && 'gpuBackend' in data) {
      const candidate = (data as { readonly gpuBackend: unknown }).gpuBackend
      if (candidate === 'auto' || candidate === 'webgpu' || candidate === 'webgl2') {
        this.gpuBackend = candidate
      }
      return true
    }
    if (msg.type === 'telemetry-query') {
      const reset = Boolean((data as { readonly reset?: unknown }).reset)
      this.postTelemetry({
        type: 'telemetry-snapshot',
        worker: this.worker,
        transportMode: this.channel.getMode(),
        gpuBackend: this.gpuBackend,
        snapshot: this.telemetry.snapshot(reset),
      })
      return true
    }
    return false
  }
}
