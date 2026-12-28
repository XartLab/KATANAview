// SPDX-License-Identifier: AGPL-3.0-only
// Pure TypeScript shelf-packed LRU glyph atlas modeled on stencil-hq/tern (lib/gfx/src/atlas.rs).
// Zero Three.js and zero DOM dependencies so it runs deterministically in Workers and Node/Vitest.

export const DEFAULT_ATLAS_SIZE = 2048
export const INITIAL_ATLAS_ROWS = 256
export const ATLAS_PADDING = 1

export interface ShelfGlyphAtlasOptions {
  /** Maximum atlas width and height in texels (default 2048). */
  readonly maxSize?: number
  /** Initial allocated row count before progressive doubling (default 256). */
  readonly initialRows?: number
  /** Gutter padding around each glyph in texels (default 1). */
  readonly padding?: number
  /** Bytes per texel in the CPU staging pixel buffer: 1 (R8/A8) or 4 (RGBA8, default 4). */
  readonly bytesPerTexel?: 1 | 4
}

export interface GlyphAllocation {
  readonly key: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly u0: number
  readonly v0: number
  readonly u1: number
  readonly v1: number
  readonly pageWidth: number
  readonly pageHeight: number
}

export interface GlyphDirtyRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface Shelf {
  readonly y: number
  readonly height: number
  nextX: number
  lastUsedTick: number
  keys: string[]
}

interface GlyphEntry {
  readonly key: string
  x: number
  y: number
  readonly width: number
  readonly height: number
  shelfIndex: number
  lastUsedTick: number
}

function toPositiveInt(value: number | undefined, fallback: number, min = 1): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.floor(value))
}

/**
 * Shelf-packed texture atlas with progressive row doubling (256 -> 512 -> 1024 -> 2048),
 * LRU shelf eviction with clean MRU repacking fallback, and dirty-rect GPU upload tracking.
 */
export class ShelfGlyphAtlas {
  private readonly maxAtlasSize: number
  private readonly glyphPadding: number
  private readonly bpp: 1 | 4
  private pageW: number
  private pageH: number
  private nextY: number
  private shelves: Shelf[] = []
  private readonly entries = new Map<string, GlyphEntry>()
  private pixels: Uint8Array
  private tick = 0
  private atlasVersion = 1
  private atlasEpoch = 1
  private evictions = 0
  private resizedFlag = false
  private dirtyRect: { minX: number; minY: number; maxX: number; maxY: number } | null = null

  constructor(options: ShelfGlyphAtlasOptions = {}) {
    this.maxAtlasSize = toPositiveInt(options.maxSize, DEFAULT_ATLAS_SIZE, 4)
    const defaultInit = Math.min(INITIAL_ATLAS_ROWS, this.maxAtlasSize)
    this.pageW = this.maxAtlasSize
    this.pageH = Math.min(this.maxAtlasSize, toPositiveInt(options.initialRows, defaultInit, 1))
    this.glyphPadding =
      options.padding === undefined || !Number.isFinite(options.padding)
        ? ATLAS_PADDING
        : Math.max(0, Math.floor(options.padding))
    this.bpp = options.bytesPerTexel ?? 4
    this.nextY = this.glyphPadding
    this.pixels = new Uint8Array(this.pageW * this.pageH * this.bpp)
  }

  get width(): number {
    return this.pageW
  }

  get height(): number {
    return this.pageH
  }

  get maxSize(): number {
    return this.maxAtlasSize
  }

  get padding(): number {
    return this.glyphPadding
  }

  get bytesPerTexel(): 1 | 4 {
    return this.bpp
  }

  get size(): number {
    return this.entries.size
  }

  /** Incremented whenever the backing texture dimensions grow. */
  get version(): number {
    return this.atlasVersion
  }

  /** Incremented whenever eviction or clear invalidates prior glyph coordinates. */
  get epoch(): number {
    return this.atlasEpoch
  }

  get evictionCount(): number {
    return this.evictions
  }

  /** Returns the tightly packed CPU staging buffer (width * height * bytesPerTexel). */
  get pixelBuffer(): Uint8Array {
    return this.pixels
  }

  /** Returns true once after a progressive height resize occurred, then resets the flag. */
  consumeResized(): boolean {
    const value = this.resizedFlag
    this.resizedFlag = false
    return value
  }

  /** Returns the union dirty rectangle since the last consume call, or null if clean. */
  consumeDirtyRect(): GlyphDirtyRect | null {
    if (!this.dirtyRect) return null
    const rect: GlyphDirtyRect = {
      x: this.dirtyRect.minX,
      y: this.dirtyRect.minY,
      width: this.dirtyRect.maxX - this.dirtyRect.minX,
      height: this.dirtyRect.maxY - this.dirtyRect.minY,
    }
    this.dirtyRect = null
    return rect.width > 0 && rect.height > 0 ? rect : null
  }

  has(key: string): boolean {
    return this.entries.has(key)
  }

  /** Looks up a cached glyph, updating its LRU timestamp and returning normalized UVs. */
  get(key: string): GlyphAllocation | null {
    const entry = this.entries.get(key)
    if (!entry) return null
    this.touchEntry(entry)
    return this.toAllocation(entry)
  }

  /** Returns a snapshot of all live allocations (useful for diagnostics and verification). */
  allocations(): GlyphAllocation[] {
    const result: GlyphAllocation[] = []
    for (const entry of this.entries.values()) {
      result.push(this.toAllocation(entry))
    }
    return result
  }

  /** Clears all cached glyphs and shelves while keeping the current page dimensions. */
  clear(): void {
    this.entries.clear()
    this.shelves = []
    this.nextY = this.glyphPadding
    this.pixels.fill(0)
    this.atlasEpoch += 1
    this.dirtyRect = null
  }

  /**
   * Allocates or fetches a glyph rectangle by key.
   * Rejects zero, negative, non-integer, or oversized (> maxSize - 2 * padding) dimensions with null.
   */
  allocate(key: string, width: number, height: number, pixels?: Uint8Array): GlyphAllocation | null {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      return null
    }
    const maxGlyphDim = this.maxAtlasSize - this.glyphPadding * 2
    if (width > maxGlyphDim || height > maxGlyphDim) {
      return null
    }

    const existing = this.entries.get(key)
    if (existing && existing.width === width && existing.height === height) {
      this.touchEntry(existing)
      if (pixels) {
        this.blitPixels(existing.x, existing.y, width, height, pixels)
        this.markDirty(existing.x, existing.y, width, height)
      }
      return this.toAllocation(existing)
    }
    if (existing) {
      this.removeKeyFromShelf(existing)
      this.entries.delete(key)
    }

    const now = ++this.tick
    let placed = this.tryPlace(key, width, height, now)

    if (!placed && this.pageH < this.maxAtlasSize) {
      this.growForHeight(height)
      placed = this.tryPlace(key, width, height, now)
    }

    if (!placed) {
      placed = this.evictAndPlace(key, width, height, now)
    }

    if (!placed) {
      return null
    }

    if (pixels) {
      this.blitPixels(placed.x, placed.y, width, height, pixels)
    }
    this.markDirty(placed.x, placed.y, width, height)
    return this.toAllocation(placed)
  }

  private touchEntry(entry: GlyphEntry): void {
    const now = ++this.tick
    entry.lastUsedTick = now
    const shelf = this.shelves[entry.shelfIndex]
    if (shelf) {
      shelf.lastUsedTick = now
    }
  }

  private toAllocation(entry: GlyphEntry): GlyphAllocation {
    return {
      key: entry.key,
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
      u0: entry.x / this.pageW,
      v0: entry.y / this.pageH,
      u1: (entry.x + entry.width) / this.pageW,
      v1: (entry.y + entry.height) / this.pageH,
      pageWidth: this.pageW,
      pageHeight: this.pageH,
    }
  }

  private removeKeyFromShelf(entry: GlyphEntry): void {
    const shelf = this.shelves[entry.shelfIndex]
    if (!shelf) return
    const idx = shelf.keys.indexOf(entry.key)
    if (idx >= 0) {
      shelf.keys.splice(idx, 1)
    }
  }

  private tryPlace(key: string, width: number, height: number, now: number): GlyphEntry | null {
    const pad = this.glyphPadding
    // Match Tern atlas.rs shelve(): pick shortest shelf that fits h without excessive waste.
    const maxWasteHeight = height + Math.floor(height / 3) + 2
    let bestIdx = -1
    let bestHeight = Number.POSITIVE_INFINITY
    for (let i = 0; i < this.shelves.length; i += 1) {
      const shelf = this.shelves[i]
      if (
        shelf.height >= height &&
        shelf.height <= maxWasteHeight &&
        shelf.nextX + width + pad <= this.pageW &&
        shelf.height < bestHeight
      ) {
        bestHeight = shelf.height
        bestIdx = i
      }
    }

    if (bestIdx >= 0) {
      const shelf = this.shelves[bestIdx]
      const x = shelf.nextX
      const y = shelf.y
      shelf.nextX += width + pad
      shelf.lastUsedTick = now
      shelf.keys.push(key)
      const entry: GlyphEntry = {
        key,
        x,
        y,
        width,
        height,
        shelfIndex: bestIdx,
        lastUsedTick: now,
      }
      this.entries.set(key, entry)
      return entry
    }

    if (this.nextY + height + pad <= this.pageH && pad + width + pad <= this.pageW) {
      const y = this.nextY
      this.nextY += height + pad
      const shelfIndex = this.shelves.length
      const shelf: Shelf = {
        y,
        height,
        nextX: pad + width + pad,
        lastUsedTick: now,
        keys: [key],
      }
      this.shelves.push(shelf)
      const entry: GlyphEntry = {
        key,
        x: pad,
        y,
        width,
        height,
        shelfIndex,
        lastUsedTick: now,
      }
      this.entries.set(key, entry)
      return entry
    }

    return null
  }

  private growForHeight(neededGlyphHeight: number): void {
    const neededY = this.nextY + neededGlyphHeight + this.glyphPadding
    let nextHeight = this.pageH
    while (nextHeight < this.maxAtlasSize && neededY > nextHeight) {
      nextHeight = Math.min(this.maxAtlasSize, nextHeight * 2)
    }
    if (nextHeight <= this.pageH) return

    const nextPixels = new Uint8Array(this.pageW * nextHeight * this.bpp)
    nextPixels.set(this.pixels)
    this.pixels = nextPixels
    this.pageH = nextHeight
    this.atlasVersion += 1
    this.resizedFlag = true
    this.markDirty(0, 0, this.pageW, this.pageH)
  }

  private evictAndPlace(key: string, width: number, height: number, now: number): GlyphEntry | null {
    // Fast path: reuse the least-recently-used shelf that is already tall enough for this glyph.
    let victimIdx = -1
    let oldestTick = Number.POSITIVE_INFINITY
    for (let i = 0; i < this.shelves.length; i += 1) {
      const shelf = this.shelves[i]
      if (shelf.height >= height && shelf.lastUsedTick < oldestTick) {
        oldestTick = shelf.lastUsedTick
        victimIdx = i
      }
    }

    if (victimIdx >= 0) {
      const shelf = this.shelves[victimIdx]
      const pad = this.glyphPadding
      for (const oldKey of shelf.keys) {
        if (this.entries.delete(oldKey)) {
          this.evictions += 1
        }
      }
      shelf.keys = []
      shelf.nextX = pad + width + pad
      shelf.lastUsedTick = now
      this.clearRows(shelf.y, shelf.height)
      this.markDirty(0, shelf.y, this.pageW, shelf.height)
      this.atlasEpoch += 1

      shelf.keys.push(key)
      const entry: GlyphEntry = {
        key,
        x: pad,
        y: shelf.y,
        width,
        height,
        shelfIndex: victimIdx,
        lastUsedTick: now,
      }
      this.entries.set(key, entry)
      return entry
    }

    // Fallback: no single shelf is tall enough -> snapshot MRU entries, clear, place new glyph, repack survivors.
    const ordered = [...this.entries.values()].sort((a, b) => b.lastUsedTick - a.lastUsedTick)
    const snapshots = ordered.map((item) => ({
      entry: item,
      patch: this.extractPixels(item.x, item.y, item.width, item.height),
    }))

    this.entries.clear()
    this.shelves = []
    this.nextY = this.glyphPadding
    this.pixels.fill(0)
    this.atlasEpoch += 1

    const placedNew = this.tryPlace(key, width, height, now)
    if (!placedNew) {
      this.evictions += snapshots.length
      return null
    }

    for (const { entry, patch } of snapshots) {
      const reinserted = this.tryPlace(entry.key, entry.width, entry.height, entry.lastUsedTick)
      if (reinserted) {
        this.blitPixels(reinserted.x, reinserted.y, entry.width, entry.height, patch)
      } else {
        this.evictions += 1
      }
    }
    this.markDirty(0, 0, this.pageW, this.pageH)
    return placedNew
  }

  private clearRows(startY: number, rowCount: number): void {
    const rowBytes = this.pageW * this.bpp
    const start = Math.max(0, startY) * rowBytes
    const end = Math.min(this.pageH, startY + rowCount) * rowBytes
    if (end > start) {
      this.pixels.fill(0, start, end)
    }
  }

  private extractPixels(x: number, y: number, width: number, height: number): Uint8Array {
    const out = new Uint8Array(width * height * this.bpp)
    const rowBytes = width * this.bpp
    const stride = this.pageW * this.bpp
    for (let row = 0; row < height; row += 1) {
      const srcOff = (y + row) * stride + x * this.bpp
      out.set(this.pixels.subarray(srcOff, srcOff + rowBytes), row * rowBytes)
    }
    return out
  }

  private blitPixels(x: number, y: number, width: number, height: number, src: Uint8Array): void {
    const rowBytes = width * this.bpp
    if (src.length < rowBytes * height) return
    const stride = this.pageW * this.bpp
    for (let row = 0; row < height; row += 1) {
      const srcOff = row * rowBytes
      const dstOff = (y + row) * stride + x * this.bpp
      this.pixels.set(src.subarray(srcOff, srcOff + rowBytes), dstOff)
    }
  }

  private markDirty(x: number, y: number, width: number, height: number): void {
    const minX = Math.max(0, x)
    const minY = Math.max(0, y)
    const maxX = Math.min(this.pageW, x + width)
    const maxY = Math.min(this.pageH, y + height)
    if (maxX <= minX || maxY <= minY) return
    if (!this.dirtyRect) {
      this.dirtyRect = { minX, minY, maxX, maxY }
      return
    }
    this.dirtyRect.minX = Math.min(this.dirtyRect.minX, minX)
    this.dirtyRect.minY = Math.min(this.dirtyRect.minY, minY)
    this.dirtyRect.maxX = Math.max(this.dirtyRect.maxX, maxX)
    this.dirtyRect.maxY = Math.max(this.dirtyRect.maxY, maxY)
  }
}
