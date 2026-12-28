// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ATLAS_PADDING,
  DEFAULT_ATLAS_SIZE,
  INITIAL_ATLAS_ROWS,
  ShelfGlyphAtlas,
  type GlyphAllocation,
} from './glyph-atlas'

function assertNoOverlaps(rects: readonly GlyphAllocation[], padding: number): void {
  for (let i = 0; i < rects.length; i += 1) {
    const a = rects[i]
    expect(a.x).toBeGreaterThanOrEqual(padding)
    expect(a.y).toBeGreaterThanOrEqual(padding)
    expect(a.x + a.width + padding).toBeLessThanOrEqual(a.pageWidth)
    expect(a.y + a.height + padding).toBeLessThanOrEqual(a.pageHeight)
    expect(a.u0).toBeGreaterThanOrEqual(0)
    expect(a.v0).toBeGreaterThanOrEqual(0)
    expect(a.u1).toBeLessThanOrEqual(1)
    expect(a.v1).toBeLessThanOrEqual(1)
    expect(a.u0).toBeLessThan(a.u1)
    expect(a.v0).toBeLessThan(a.v1)

    for (let j = i + 1; j < rects.length; j += 1) {
      const b = rects[j]
      const separated =
        a.x + a.width + padding <= b.x ||
        b.x + b.width + padding <= a.x ||
        a.y + a.height + padding <= b.y ||
        b.y + b.height + padding <= a.y
      expect(separated).toBe(true)
    }
  }
}

describe('ShelfGlyphAtlas', () => {
  it('starts with Tern-aligned defaults and handles cache hits without duplicate allocation', () => {
    const atlas = new ShelfGlyphAtlas()
    expect(atlas.width).toBe(DEFAULT_ATLAS_SIZE)
    expect(atlas.height).toBe(INITIAL_ATLAS_ROWS)
    expect(atlas.padding).toBe(ATLAS_PADDING)
    expect(atlas.consumeDirtyRect()).toBeNull()

    const first = atlas.allocate('0@12', 10, 16)
    expect(first).not.toBeNull()
    expect(first!.x).toBe(ATLAS_PADDING)
    expect(first!.y).toBe(ATLAS_PADDING)
    expect(first!.u0).toBeCloseTo(ATLAS_PADDING / DEFAULT_ATLAS_SIZE, 10)
    expect(first!.v0).toBeCloseTo(ATLAS_PADDING / INITIAL_ATLAS_ROWS, 10)
    expect(first!.u1).toBeCloseTo((ATLAS_PADDING + 10) / DEFAULT_ATLAS_SIZE, 10)
    expect(first!.v1).toBeCloseTo((ATLAS_PADDING + 16) / INITIAL_ATLAS_ROWS, 10)

    const hit = atlas.allocate('0@12', 10, 16)
    expect(hit).toEqual(first)
    expect(atlas.size).toBe(1)
    expect(atlas.get('0@12')).toEqual(first)
    expect(atlas.get('missing')).toBeNull()
  })

  it('rejects zero, negative, non-integer, and oversized glyph dimensions', () => {
    const atlas = new ShelfGlyphAtlas({ maxSize: 64, initialRows: 32, padding: 2 })
    expect(atlas.allocate('zero-w', 0, 10)).toBeNull()
    expect(atlas.allocate('zero-h', 10, 0)).toBeNull()
    expect(atlas.allocate('neg', -4, 10)).toBeNull()
    expect(atlas.allocate('frac', 8.5, 10)).toBeNull()
    expect(atlas.allocate('nan', Number.NaN, 10)).toBeNull()
    expect(atlas.allocate('too-wide', 61, 10)).toBeNull()
    expect(atlas.allocate('too-tall', 10, 61)).toBeNull()
    expect(atlas.size).toBe(0)

    // Exact maximum size (maxSize - 2 * padding = 60) must succeed after progressive growth.
    const exactMax = atlas.allocate('exact-max', 60, 60)
    expect(exactMax).not.toBeNull()
    expect(atlas.height).toBe(64)
    expect(exactMax!.x).toBe(2)
    expect(exactMax!.y).toBe(2)
  })

  it('grows height progressively (256 -> 512 -> 1024 -> 2048) while preserving pixels and updating UVs', () => {
    const atlas = new ShelfGlyphAtlas({ maxSize: 2048, initialRows: 256, padding: 1, bytesPerTexel: 1 })
    const markerPixels = new Uint8Array(120 * 120).fill(217)
    const first = atlas.allocate('first', 120, 120, markerPixels)!
    expect(atlas.height).toBe(256)
    expect(atlas.version).toBe(1)
    expect(atlas.consumeResized()).toBe(false)

    // Fill rows to trigger 256 -> 512 -> 1024 -> 2048 growth.
    let grewTo512 = false
    let grewTo1024 = false
    let grewTo2048 = false
    // 每行 3 个，连 first 在内 15 行 1815px：长到 2048 而不淘汰（再多就按最久未用淘汰，first 会被换掉）。
    for (let i = 0; i < 45; i += 1) {
      const alloc = atlas.allocate(`tile-${i}`, 600, 120)
      expect(alloc).not.toBeNull()
      if (atlas.height === 512) grewTo512 = true
      if (atlas.height === 1024) grewTo1024 = true
      if (atlas.height === 2048) grewTo2048 = true
    }

    expect(grewTo512).toBe(true)
    expect(grewTo1024).toBe(true)
    expect(grewTo2048).toBe(true)
    expect(atlas.version).toBeGreaterThanOrEqual(4)
    expect(atlas.consumeResized()).toBe(true)
    expect(atlas.consumeResized()).toBe(false)

    // Existing glyph kept its exact texel coordinates, pixel data, and re-normalized v0/v1.
    const refreshed = atlas.get('first')!
    expect(refreshed.x).toBe(first.x)
    expect(refreshed.y).toBe(first.y)
    expect(refreshed.pageHeight).toBe(2048)
    expect(refreshed.v0).toBeCloseTo(first.y / 2048, 10)
    expect(refreshed.v1).toBeCloseTo((first.y + 120) / 2048, 10)
    expect(atlas.pixelBuffer[first.y * atlas.width + first.x]).toBe(217)

    assertNoOverlaps(atlas.allocations(), atlas.padding)
  })

  it('evicts least-recently-used shelves when full at maxSize while retaining hot glyphs', () => {
    const atlas = new ShelfGlyphAtlas({ maxSize: 64, initialRows: 64, padding: 1, bytesPerTexel: 1 })
    // Three 20px-tall shelves fit in 64px height: y = 1, 22, 43 (nextY = 64).
    const s0 = atlas.allocate('cold-shelf', 60, 20, new Uint8Array(60 * 20).fill(11))
    const s1 = atlas.allocate('hot-shelf-1', 60, 20, new Uint8Array(60 * 20).fill(22))
    const s2 = atlas.allocate('hot-shelf-2', 60, 20, new Uint8Array(60 * 20).fill(33))
    expect(s0).not.toBeNull()
    expect(s1).not.toBeNull()
    expect(s2).not.toBeNull()

    // Touch hot-shelf-1 and hot-shelf-2 so cold-shelf is strictly oldest.
    expect(atlas.get('hot-shelf-1')).not.toBeNull()
    expect(atlas.get('hot-shelf-2')).not.toBeNull()

    const incoming = atlas.allocate('new-glyph', 50, 20, new Uint8Array(50 * 20).fill(99))
    expect(incoming).not.toBeNull()
    expect(atlas.has('cold-shelf')).toBe(false)
    expect(atlas.has('hot-shelf-1')).toBe(true)
    expect(atlas.has('hot-shelf-2')).toBe(true)
    expect(atlas.has('new-glyph')).toBe(true)
    expect(atlas.evictionCount).toBe(1)
    expect(incoming!.y).toBe(s0!.y)
    assertNoOverlaps(atlas.allocations(), atlas.padding)
  })

  it('repacks cleanly when a taller glyph arrives on a full atlas of short shelves', () => {
    const atlas = new ShelfGlyphAtlas({ maxSize: 64, initialRows: 64, padding: 1, bytesPerTexel: 1 })
    for (let i = 0; i < 6; i += 1) {
      const px = new Uint8Array(60 * 9).fill(10 + i)
      expect(atlas.allocate(`short-${i}`, 60, 9, px)).not.toBeNull()
    }
    // Keep short-5 hottest.
    expect(atlas.get('short-5')).not.toBeNull()

    // 40px-tall glyph cannot fit any 9px shelf -> triggers LRU repack.
    const tall = atlas.allocate('tall-glyph', 50, 40, new Uint8Array(50 * 40).fill(200))
    expect(tall).not.toBeNull()
    expect(atlas.has('tall-glyph')).toBe(true)
    expect(atlas.has('short-5')).toBe(true)
    expect(atlas.evictionCount).toBeGreaterThan(0)

    const survivor = atlas.get('short-5')!
    expect(atlas.pixelBuffer[survivor.y * atlas.width + survivor.x]).toBe(15)
    assertNoOverlaps(atlas.allocations(), atlas.padding)
  })

  it('tracks and consumes dirty upload rectangles accurately', () => {
    const atlas = new ShelfGlyphAtlas({ maxSize: 128, initialRows: 64, padding: 1 })
    expect(atlas.consumeDirtyRect()).toBeNull()

    const a = atlas.allocate('a', 10, 12)!
    const b = atlas.allocate('b', 14, 12)!
    const dirty = atlas.consumeDirtyRect()
    expect(dirty).toEqual({
      x: a.x,
      y: a.y,
      width: b.x + b.width - a.x,
      height: 12,
    })
    expect(atlas.consumeDirtyRect()).toBeNull()

    // Cache hit without pixel update leaves atlas clean.
    expect(atlas.allocate('a', 10, 12)).not.toBeNull()
    expect(atlas.consumeDirtyRect()).toBeNull()

    // Cache hit WITH pixel update dirties only that glyph rect.
    expect(atlas.allocate('a', 10, 12, new Uint8Array(10 * 12 * 4).fill(255))).not.toBeNull()
    expect(atlas.consumeDirtyRect()).toEqual({ x: a.x, y: a.y, width: 10, height: 12 })
  })

  it('maintains zero-overlap and [0, 1] UV invariants across 250 mixed allocations', () => {
    const atlas = new ShelfGlyphAtlas({ maxSize: 256, initialRows: 64, padding: 1, bytesPerTexel: 1 })
    let seed = 0x51a7_3319
    const nextRand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }

    for (let i = 0; i < 250; i += 1) {
      const w = 8 + (nextRand() % 48)
      const h = 8 + (nextRand() % 44)
      const alloc = atlas.allocate(`g-${i % 140}`, w, h)
      expect(alloc).not.toBeNull()
      if (i % 7 === 0) {
        atlas.get(`g-${(i - 3 + 140) % 140}`)
      }
    }

    assertNoOverlaps(atlas.allocations(), atlas.padding)
  })
})
