// SPDX-License-Identifier: AGPL-3.0-only
// Lock-free SPSC (Single-Producer Single-Consumer) Ring Buffer over SharedArrayBuffer + Atomics,
// with automatic Transferable ArrayBuffer fallback when crossOriginIsolated is unavailable.
// Frame header matches @katanaview/domain-primitives ZeroCopyFrameHeader (16 bytes).

export const ZERO_COPY_MAGIC = 0x4b54_4e31
export const ZERO_COPY_WRAP_MAGIC = 0x5752_4150
export const FRAME_HEADER_BYTES = 16
export const RING_CONTROL_BYTES = 128
const WRITE_CURSOR_I32_INDEX = 0
const READ_CURSOR_I32_INDEX = 16 // 64-byte cache-line separation (16 * 4 bytes)

export const FRAME_KIND = {
  FOOTPRINT_INSTANCES: 1,
  HEAT_TILE: 2,
  TRADE_BATCH: 3,
  TELEMETRY_SNAPSHOT: 4,
} as const

export type FrameKind = (typeof FRAME_KIND)[keyof typeof FRAME_KIND]

export interface DecodedFrame {
  readonly kind: number
  readonly traceId: number
  readonly payload: Float32Array
}

export interface TransferableFrameEnvelope {
  readonly type: 'zc-frame'
  readonly kind: number
  readonly traceId: number
  readonly buffer: ArrayBuffer
  readonly floatLength: number
}

export function isSharedArrayBufferSupported(): boolean {
  return (
    typeof SharedArrayBuffer !== 'undefined' &&
    typeof Atomics !== 'undefined' &&
    (typeof crossOriginIsolated === 'undefined' || crossOriginIsolated === true)
  )
}

function alignTo4(bytes: number): number {
  const rem = bytes & 3
  return rem === 0 ? bytes : bytes + (4 - rem)
}

/** Allocates a SharedArrayBuffer sized for control cache lines + data capacity (multiple of 4). */
export function createZeroCopyRingBuffer(dataCapacityBytes: number): SharedArrayBuffer {
  const cap = Math.max(256, alignTo4(dataCapacityBytes))
  return new SharedArrayBuffer(RING_CONTROL_BYTES + cap)
}

/**
 * Wait-free single-producer / single-consumer ring buffer for Float32Array frames.
 * Uses Atomics.load/store acquire-release ordering on separate 64-byte cache lines.
 */
export class SpscFloat32Ring {
  private readonly control: Int32Array
  private readonly dataBytes: Uint8Array
  private readonly dataView: DataView
  private readonly capacity: number

  constructor(buffer: SharedArrayBuffer) {
    if (buffer.byteLength < RING_CONTROL_BYTES + 64) {
      throw new RangeError('SharedArrayBuffer too small for SpscFloat32Ring')
    }
    this.control = new Int32Array(buffer, 0, RING_CONTROL_BYTES / 4)
    this.dataBytes = new Uint8Array(buffer, RING_CONTROL_BYTES)
    this.dataView = new DataView(buffer, RING_CONTROL_BYTES)
    this.capacity = this.dataBytes.byteLength
  }

  getCapacityBytes(): number {
    return this.capacity
  }

  /** Attempts to enqueue one Float32Array frame without heap allocation; returns false if full. */
  tryWriteFloat32(kind: number, traceId: number, payload: Float32Array): boolean {
    const payloadBytes = payload.byteLength
    const frameBytes = FRAME_HEADER_BYTES + payloadBytes
    if (frameBytes >= this.capacity) {
      return false
    }

    const writePos = Atomics.load(this.control, WRITE_CURSOR_I32_INDEX)
    const readPos = Atomics.load(this.control, READ_CURSOR_I32_INDEX)
    let targetWrite: number
    let nextWrite: number

    if (writePos < readPos) {
      // Wrapping is forbidden while writePos trails readPos; keep a 1-byte sentinel gap.
      if (frameBytes > readPos - writePos - 1) {
        return false
      }
      targetWrite = writePos
      nextWrite = writePos + frameBytes
    } else {
      const tailSpace = this.capacity - writePos
      if (tailSpace >= frameBytes) {
        // Preserve a 1-byte sentinel gap so publishing nextWrite = 0 cannot collide with readPos = 0.
        if (tailSpace === frameBytes && readPos === 0) {
          return false
        }
        targetWrite = writePos
        nextWrite = (writePos + frameBytes) % this.capacity
      } else {
        // Must wrap to 0: require [0..frameBytes) free with >= 1 sentinel byte before readPos.
        if (readPos <= frameBytes) {
          return false
        }
        if (tailSpace >= FRAME_HEADER_BYTES) {
          this.dataView.setUint32(writePos, ZERO_COPY_WRAP_MAGIC, true)
        }
        targetWrite = 0
        nextWrite = frameBytes
      }
    }

    this.dataView.setUint32(targetWrite + 0, ZERO_COPY_MAGIC, true)
    this.dataView.setUint32(targetWrite + 4, kind >>> 0, true)
    this.dataView.setUint32(targetWrite + 8, payloadBytes >>> 0, true)
    this.dataView.setUint32(targetWrite + 12, traceId >>> 0, true)

    if (payloadBytes > 0) {
      const srcBytes = new Uint8Array(payload.buffer, payload.byteOffset, payloadBytes)
      this.dataBytes.set(srcBytes, targetWrite + FRAME_HEADER_BYTES)
    }

    Atomics.store(this.control, WRITE_CURSOR_I32_INDEX, nextWrite)
    Atomics.notify(this.control, WRITE_CURSOR_I32_INDEX, 1)
    return true
  }

  /** Pops the next Float32Array frame if available, returning null when empty. */
  tryReadFloat32(): DecodedFrame | null {
    let readPos = Atomics.load(this.control, READ_CURSOR_I32_INDEX)
    const writePos = Atomics.load(this.control, WRITE_CURSOR_I32_INDEX)
    if (readPos === writePos) {
      return null
    }

    if (this.capacity - readPos < FRAME_HEADER_BYTES) {
      readPos = 0
      if (readPos === writePos) {
        Atomics.store(this.control, READ_CURSOR_I32_INDEX, 0)
        return null
      }
    }

    let magic = this.dataView.getUint32(readPos, true)
    if (magic === ZERO_COPY_WRAP_MAGIC) {
      readPos = 0
      if (readPos === writePos) {
        Atomics.store(this.control, READ_CURSOR_I32_INDEX, 0)
        return null
      }
      magic = this.dataView.getUint32(readPos, true)
    }

    if (magic !== ZERO_COPY_MAGIC) {
      // Recover read pointer safely on corrupt frame header
      Atomics.store(this.control, READ_CURSOR_I32_INDEX, writePos)
      return null
    }

    const kind = this.dataView.getUint32(readPos + 4, true)
    const payloadBytes = this.dataView.getUint32(readPos + 8, true)
    const traceId = this.dataView.getUint32(readPos + 12, true)
    const start = readPos + FRAME_HEADER_BYTES
    if (
      payloadBytes % 4 !== 0 ||
      start + payloadBytes > this.capacity ||
      (readPos < writePos && start + payloadBytes > writePos)
    ) {
      Atomics.store(this.control, READ_CURSOR_I32_INDEX, writePos)
      return null
    }

    const copy = this.dataBytes.slice(start, start + payloadBytes)
    const payload = new Float32Array(copy.buffer, 0, payloadBytes / 4)

    const nextRead = (start + payloadBytes) % this.capacity
    Atomics.store(this.control, READ_CURSOR_I32_INDEX, nextRead)
    return { kind, traceId, payload }
  }
}

export type TransferPoster = (message: TransferableFrameEnvelope, transfer: Transferable[]) => void

/**
 * Dual-mode zero-copy channel: prefers lock-free SharedArrayBuffer SpscFloat32Ring when attached,
 * falling back to Transferable ArrayBuffer postMessage when crossOriginIsolated is disabled.
 */
export class ZeroCopyChannel {
  private ring: SpscFloat32Ring | null
  private readonly postTransfer: TransferPoster | null

  constructor(ringBuffer: SharedArrayBuffer | null, postTransfer: TransferPoster | null) {
    this.ring = ringBuffer ? new SpscFloat32Ring(ringBuffer) : null
    this.postTransfer = postTransfer
  }

  attachRing(ringBuffer: SharedArrayBuffer): void {
    this.ring = new SpscFloat32Ring(ringBuffer)
  }

  getMode(): 'sab-ring' | 'transferable' | 'noop' {
    if (this.ring !== null) return 'sab-ring'
    if (this.postTransfer !== null) return 'transferable'
    return 'noop'
  }

  sendFloat32(kind: number, traceId: number, payload: Float32Array): boolean {
    if (this.ring !== null && this.ring.tryWriteFloat32(kind, traceId, payload)) {
      return true
    }
    if (this.postTransfer !== null) {
      const owned =
        payload.byteOffset === 0 &&
        payload.byteLength === payload.buffer.byteLength &&
        payload.buffer instanceof ArrayBuffer
          ? payload.buffer
          : payload.slice().buffer
      this.postTransfer(
        {
          type: 'zc-frame',
          kind,
          traceId,
          buffer: owned,
          floatLength: payload.length,
        },
        [owned],
      )
      return true
    }
    return false
  }
}
