// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import vectors from './book.vectors.json' with { type: 'json' }
import {
  createReferenceBookHeatEngine,
  HEAT_TILE_COLUMNS,
  loadBookWasm,
  type DepthDiffInput,
} from './index'

const wasmPath = resolve(import.meta.dirname, '../wasm/book.wasm')

describe('@katanaview/book-wasm golden vectors', () => {
  const diffs: readonly DepthDiffInput[] = vectors.diffs.map(([side, price, qty]) => ({
    side: side === 1 ? 1 : -1,
    price: price!,
    qty: qty!,
  }))

  it('matches reference L2 reconciliation and 128x256 HeatGrid tile layout', () => {
    const engine = createReferenceBookHeatEngine(vectors.tickSize, vectors.columnMs, vectors.maxSpans)!
    engine.applyDiffs(diffs, true)
    const dirty = engine.writeHeatColumn(vectors.columnTimeMs)
    const tile = dirty.find(
      (t) => t.spanIndex === vectors.expectedTile.spanIndex && t.baseTick === vectors.expectedTile.baseTick,
    )
    expect(tile).toBeDefined()
    const col = vectors.expectedTile.colInTile
    expect(tile!.data[200 * HEAT_TILE_COLUMNS + col]).toBe(vectors.expectedTile.row200Val)
    expect(tile!.data[202 * HEAT_TILE_COLUMNS + col]).toBe(vectors.expectedTile.row202Val)
    expect(tile!.data[201 * HEAT_TILE_COLUMNS + col]).toBe(vectors.expectedTile.row201Val)
    expect(tile!.data[200 * HEAT_TILE_COLUMNS + 0]).toBe(vectors.expectedTile.unwrittenSampleVal)
    engine.dispose()
  })

  it.skipIf(!existsSync(wasmPath))('matches compiled Rust WASM binary', async () => {
    const mod = await loadBookWasm(readFileSync(wasmPath))
    const engine = mod.create(vectors.tickSize, vectors.columnMs, vectors.maxSpans)!
    engine.applyDiffs(diffs, true)
    const dirty = engine.writeHeatColumn(vectors.columnTimeMs)
    const tile = dirty.find(
      (t) => t.spanIndex === vectors.expectedTile.spanIndex && t.baseTick === vectors.expectedTile.baseTick,
    )
    expect(tile).toBeDefined()
    const col = vectors.expectedTile.colInTile
    expect(tile!.data[200 * HEAT_TILE_COLUMNS + col]).toBe(vectors.expectedTile.row200Val)
    expect(tile!.data[202 * HEAT_TILE_COLUMNS + col]).toBe(vectors.expectedTile.row202Val)
    expect(tile!.data[200 * HEAT_TILE_COLUMNS + 0]).toBe(vectors.expectedTile.unwrittenSampleVal)
    engine.dispose()
  })
})
