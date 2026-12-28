// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  FRAME_KIND,
  SpscFloat32Ring,
  ZeroCopyChannel,
  createZeroCopyRingBuffer,
  type TransferableFrameEnvelope,
} from './zero-copy-ring.ts'
import { WorkerLatencyTracker } from './worker-telemetry.ts'

describe('SpscFloat32Ring & ZeroCopyChannel property-based concurrency invariants', () => {
  it('preserves FIFO order, traceId, and exact Float32 payloads across arbitrary wrap-arounds', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom(FRAME_KIND.FOOTPRINT_INSTANCES, FRAME_KIND.HEAT_TILE, FRAME_KIND.TRADE_BATCH),
            values: fc.array(fc.float({ noNaN: true, noDefaultInfinity: true }), { minLength: 1, maxLength: 24 }),
          }),
          { minLength: 1, maxLength: 80 },
        ),
        (frames) => {
          const sab = createZeroCopyRingBuffer(512)
          const ring = new SpscFloat32Ring(sab)
          const pending: { kind: number; traceId: number; payload: Float32Array }[] = []

          for (let i = 0; i < frames.length; i += 1) {
            const f = frames[i]!
            const payload = new Float32Array(f.values)
            const traceId = i + 1
            // Drain if full, verifying FIFO integrity on every pop
            while (!ring.tryWriteFloat32(f.kind, traceId, payload)) {
              const popped = ring.tryReadFloat32()
              expect(popped).not.toBeNull()
              const expected = pending.shift()!
              expect(popped!.kind).toBe(expected.kind)
              expect(popped!.traceId).toBe(expected.traceId)
              expect(Array.from(popped!.payload)).toEqual(Array.from(expected.payload))
            }
            pending.push({ kind: f.kind, traceId, payload })
          }

          while (pending.length > 0) {
            const popped = ring.tryReadFloat32()
            expect(popped).not.toBeNull()
            const expected = pending.shift()!
            expect(popped!.kind).toBe(expected.kind)
            expect(popped!.traceId).toBe(expected.traceId)
            expect(Array.from(popped!.payload)).toEqual(Array.from(expected.payload))
          }
          expect(ring.tryReadFloat32()).toBeNull()
        },
      ),
      { numRuns: 120 },
    )
  })

  it('falls back to Transferable ArrayBuffer postMessage when no SharedArrayBuffer ring is attached', () => {
    const received: { env: TransferableFrameEnvelope; transferCount: number }[] = []
    const ch = new ZeroCopyChannel(null, (env, transfer) => {
      received.push({ env, transferCount: transfer.length })
    })
    expect(ch.getMode()).toBe('transferable')
    const sample = new Float32Array([1.5, 2.5, 3.5, 4.5])
    expect(ch.sendFloat32(FRAME_KIND.HEAT_TILE, 77, sample)).toBe(true)
    expect(received.length).toBe(1)
    expect(received[0]!.transferCount).toBe(1)
    expect(received[0]!.env.traceId).toBe(77)
    expect(Array.from(new Float32Array(received[0]!.env.buffer))).toEqual([1.5, 2.5, 3.5, 4.5])
  })

  it('computes non-decreasing P50 <= P95 <= P99 <= maxMs latency percentiles without overflow', () => {
    const tracker = new WorkerLatencyTracker(64)
    for (let i = 1; i <= 100; i += 1) {
      tracker.record('wasm', i * 0.1)
    }
    const snap = tracker.snapshot(false)
    expect(snap.wasm.count).toBe(64)
    expect(snap.wasm.p50Ms).toBeLessThanOrEqual(snap.wasm.p95Ms)
    expect(snap.wasm.p95Ms).toBeLessThanOrEqual(snap.wasm.p99Ms)
    expect(snap.wasm.p99Ms).toBeLessThanOrEqual(snap.wasm.maxMs)
  })
})
