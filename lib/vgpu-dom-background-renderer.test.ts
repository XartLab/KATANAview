import { describe, expect, it } from 'vitest'
import { packDomBackgroundRows } from './vgpu-dom-background-renderer'

describe('DOM GPU background packing', () => {
  it('packs side, depth ratio, and best-row state for GPU instances', () => {
    const packed = packDomBackgroundRows([
      { top: 38, side: 'ask', ratio: 1.4, best: true, activity: 0.8, phase: 0.25 },
      { top: 57, side: 'bid', ratio: -0.2 },
    ])

    expect(Array.from(packed.slice(0, 6))).toEqual([38, 19, 0, 1, 1, 1])
    expect(packed[6]).toBeCloseTo(0.8)
    expect(packed[7]).toBeCloseTo(0.25)
    expect(Array.from(packed.slice(8, 14))).toEqual([38, 19, 1, 1, 1, 1])
    expect(packed[14]).toBeCloseTo(0.8)
    expect(packed[15]).toBeCloseTo(0.25)
    expect(Array.from(packed.slice(16, 22))).toEqual([38, 19, 2, 1, 1, 1])
    expect(packed[22]).toBeCloseTo(0.8)
    expect(packed[23]).toBeCloseTo(0.25)
    expect(Array.from(packed.slice(24, 32))).toEqual([57, 19, 0, 0, 0, 0, 0, 0])
  })

  it('caps row packing so a pathological DOM cannot grow the GPU buffer', () => {
    const packed = packDomBackgroundRows(Array.from({ length: 100 }, (_, index) => ({
      top: index * 19,
      side: 'bid' as const,
      ratio: 0.5,
    })))

    expect(packed.length).toBe(64 * 3 * 8)
    expect(packed[63 * 3 * 8]).toBeCloseTo(63 * 19)
  })
})
