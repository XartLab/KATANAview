// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  FRAME_HEADER_BYTES,
  FRAME_KIND,
  RING_CONTROL_BYTES,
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

  it('handles wrap-around cleanly across tailSpace in {0, 1, 2, 3, 4} without corrupting payloads', () => {
    for (const tailSpace of [0, 1, 2, 3, 4]) {
      const sab = new SharedArrayBuffer(RING_CONTROL_BYTES + 64 + tailSpace)
      const ring = new SpscFloat32Ring(sab)

      const f1 = new Float32Array([1, 2, 3]) // 16 + 12 = 28 bytes
      const f2 = new Float32Array([4, 5, 6, 7, 8]) // 16 + 20 = 36 bytes -> ends at 64
      const f3 = new Float32Array([99]) // 16 + 4 = 20 bytes -> wraps to 0 (readPos = 28 > 20)

      expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 1, f1)).toBe(true)
      const out1 = ring.tryReadFloat32()
      expect(out1?.traceId).toBe(1)
      expect(Array.from(out1!.payload)).toEqual([1, 2, 3])

      expect(ring.tryWriteFloat32(FRAME_KIND.TRADE_BATCH, 2, f2)).toBe(true)
      expect(ring.tryWriteFloat32(FRAME_KIND.FOOTPRINT_INSTANCES, 3, f3)).toBe(true)

      const out2 = ring.tryReadFloat32()
      expect(out2?.traceId).toBe(2)
      expect(Array.from(out2!.payload)).toEqual([4, 5, 6, 7, 8])

      const out3 = ring.tryReadFloat32()
      expect(out3?.traceId).toBe(3)
      expect(Array.from(out3!.payload)).toEqual([99])
      expect(ring.tryReadFloat32()).toBeNull()
    }
  })

  it('forbids wrapping and never overwrites unread data when writePos < readPos', () => {
    const sab = new SharedArrayBuffer(RING_CONTROL_BYTES + 64)
    const ring = new SpscFloat32Ring(sab)

    // Advance readPos = 28, then write 36 bytes so writePos wraps to 0, then 20 bytes -> writePos = 20 < readPos = 28
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 1, new Float32Array([1, 2, 3]))).toBe(true)
    expect(ring.tryReadFloat32()?.traceId).toBe(1)
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 2, new Float32Array([10, 20, 30, 40, 50]))).toBe(true)
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 3, new Float32Array([77]))).toBe(true)

    // Only 7 contiguous bytes remain (readPos - writePos - 1 = 7 < 16); must return false without wrapping.
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 4, new Float32Array(0))).toBe(false)

    const out2 = ring.tryReadFloat32()
    expect(out2?.traceId).toBe(2)
    expect(Array.from(out2!.payload)).toEqual([10, 20, 30, 40, 50])
    const out3 = ring.tryReadFloat32()
    expect(out3?.traceId).toBe(3)
    expect(Array.from(out3!.payload)).toEqual([77])
    expect(ring.tryReadFloat32()).toBeNull()

    // Adversarial tailSpace < 4 with writePos < readPos: must still refuse without touching [0..frameBytes).
    const sabTail = new SharedArrayBuffer(RING_CONTROL_BYTES + 67)
    const ringTail = new SpscFloat32Ring(sabTail)
    const ctrl = new Int32Array(sabTail, 0, RING_CONTROL_BYTES / 4)
    const bytes = new Uint8Array(sabTail, RING_CONTROL_BYTES)
    bytes.fill(0xaa)
    Atomics.store(ctrl, 0, 64) // writePos = 64 (tailSpace = 3 < 4)
    Atomics.store(ctrl, 16, 66) // readPos = 66 (> writePos)
    expect(ringTail.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 9, new Float32Array([1]))).toBe(false)
    expect(bytes[0]).toBe(0xaa)
  })

  it('preserves the 1-byte sentinel gap at exact capacity when readPos === 0', () => {
    const sab = new SharedArrayBuffer(RING_CONTROL_BYTES + 64)
    const ring = new SpscFloat32Ring(sab)

    // 16 + 32 = 48 bytes -> writePos = 48, tailSpace = 16, readPos = 0
    const first = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8])
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 11, first)).toBe(true)

    // Exact remaining 16 bytes with readPos === 0 would publish nextWrite = 0 === readPos -> must reject.
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 12, new Float32Array(0))).toBe(false)

    const poppedFirst = ring.tryReadFloat32()
    expect(poppedFirst?.traceId).toBe(11)
    expect(Array.from(poppedFirst!.payload)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])

    // Once readPos = 48 !== 0, writing the exact 16-byte tail succeeds and normalizes nextWrite = 0.
    expect(ring.tryWriteFloat32(FRAME_KIND.HEAT_TILE, 13, new Float32Array(0))).toBe(true)
    const poppedEmpty = ring.tryReadFloat32()
    expect(poppedEmpty?.traceId).toBe(13)
    expect(poppedEmpty?.payload.length).toBe(0)
    expect(ring.tryReadFloat32()).toBeNull()
  })

  it('recovers safely without throwing on corrupt payloadBytes headers', () => {
    const corruptLengths = [3, 5, 40, 1024, 0xffff_fffe]
    for (const badBytes of corruptLengths) {
      const sab = new SharedArrayBuffer(RING_CONTROL_BYTES + 64)
      const ring = new SpscFloat32Ring(sab)
      const view = new DataView(sab, RING_CONTROL_BYTES)

      expect(ring.tryWriteFloat32(FRAME_KIND.TRADE_BATCH, 5, new Float32Array([1.25, 2.5]))).toBe(true)
      expect(FRAME_HEADER_BYTES).toBe(16)
      view.setUint32(8, badBytes, true)

      expect(ring.tryReadFloat32()).toBeNull()
      // Ring cursor has recovered to writePos and accepts fresh frames cleanly.
      expect(ring.tryWriteFloat32(FRAME_KIND.TRADE_BATCH, 6, new Float32Array([3.5]))).toBe(true)
      const recovered = ring.tryReadFloat32()
      expect(recovered?.traceId).toBe(6)
      expect(Array.from(recovered!.payload)).toEqual([3.5])
    }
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
