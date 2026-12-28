// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Loader and pure-TS reference fallback for `@katanaview/book-wasm`.
 *
 * Zero DOM or Node builtins: runs identically in `src/paint-worker.ts`,
 * browsers, and Node unit tests.
 */

/** Columns per horizontal heatmap tile (`packages/chart/src/model/heat-grid.ts`). */
export const HEAT_TILE_COLUMNS = 128

/** Price ticks per vertical heatmap tile. */
export const HEAT_ROWS = 256

/** Unwritten cell sentinel (`-1`). */
export const HEAT_UNWRITTEN = -1

/** Stride per packed depth diff (`[side, price, qty]`). */
export const DIFF_STRIDE = 3

/** Single L2 depth update (`side = 1` bid, `-1` ask; `qty <= 0` removes level). */
export interface DepthDiffInput {
  readonly side: -1 | 1
  readonly price: number
  readonly qty: number
}

/** One dirty heatmap tile slice ready for direct GPU `writeTexture` upload. */
export interface DirtyHeatTile {
  readonly spanIndex: number
  readonly baseTick: number
  readonly version: number
  readonly data: Float32Array
}

/** Handle to an L2 orderbook + `HeatTileGrid` engine. */
export interface BookHeatEngineHandle {
  applyDiffs(diffs: readonly DepthDiffInput[], clear?: boolean): void
  writeHeatColumn(timeMs: number): readonly DirtyHeatTile[]
  dispose(): void
}

/** Loaded book-wasm module factory. */
export interface BookHeatModule {
  create(tickSize: number, columnMs: number, maxSpans: number): BookHeatEngineHandle | null
}

interface WasmExports {
  readonly memory: WebAssembly.Memory
  bk_alloc_f64(count: number): number
  bk_free_f64(ptr: number, count: number): void
  bk_new(tickSize: number, columnMs: number, maxSpans: number): number
  bk_drop(handle: number): void
  bk_apply_diffs(handle: number, diffsPtr: number, count: number, clear: number): void
  bk_write_column(handle: number, timeMs: number): number
  bk_dirty_meta_ptr(handle: number): number
  bk_tile_floats(): number
}

function resolveExports(raw: WebAssembly.Exports): WasmExports {
  if (!(raw.memory instanceof WebAssembly.Memory)) {
    throw new Error('book.wasm missing exported WebAssembly.Memory')
  }
  return raw as unknown as WasmExports
}

/** Instantiates compiled `book.wasm` with zero-JSON linear-memory batching. */
export async function loadBookWasm(wasm: BufferSource): Promise<BookHeatModule> {
  const { instance } = await WebAssembly.instantiate(wasm, {})
  const api = resolveExports(instance.exports)
  const tileFloats = api.bk_tile_floats() >>> 0

  return {
    create(tickSize: number, columnMs: number, maxSpans: number): BookHeatEngineHandle | null {
      const handle = api.bk_new(tickSize, columnMs, Math.max(1, Math.floor(maxSpans)) >>> 0)
      if (handle === 0) return null
      let alive = true
      let scratchPtr = 0
      let scratchCap = 0

      const ensureScratch = (count: number): number => {
        if (count <= scratchCap && scratchPtr !== 0) return scratchPtr
        if (scratchPtr !== 0) api.bk_free_f64(scratchPtr, scratchCap)
        scratchCap = Math.max(count, 512)
        scratchPtr = api.bk_alloc_f64(scratchCap)
        return scratchPtr
      }

      return {
        applyDiffs(diffs: readonly DepthDiffInput[], clear = false): void {
          if (!alive) throw new Error('BookHeatEngineHandle already disposed')
          const n = diffs.length
          if (n === 0) {
            if (clear) api.bk_apply_diffs(handle, 0, 0, 1)
            return
          }
          const needed = n * DIFF_STRIDE
          const ptr = ensureScratch(needed)
          const buf = new Float64Array(api.memory.buffer, ptr, needed)
          for (let i = 0; i < n; i++) {
            const d = diffs[i]!
            const base = i * DIFF_STRIDE
            buf[base] = d.side
            buf[base + 1] = d.price
            buf[base + 2] = d.qty
          }
          api.bk_apply_diffs(handle, ptr, n >>> 0, clear ? 1 : 0)
        },

        writeHeatColumn(timeMs: number): readonly DirtyHeatTile[] {
          if (!alive) throw new Error('BookHeatEngineHandle already disposed')
          const dirtyCount = api.bk_write_column(handle, timeMs) >>> 0
          if (dirtyCount === 0) return []
          const metaPtr = api.bk_dirty_meta_ptr(handle)
          if (metaPtr === 0) return []
          const meta = new Float64Array(api.memory.buffer, metaPtr, dirtyCount * 4)
          const out: DirtyHeatTile[] = []
          for (let i = 0; i < dirtyCount; i++) {
            const b = i * 4
            const dataPtr = meta[b + 3]!
            const view = new Float32Array(api.memory.buffer, dataPtr, tileFloats).slice()
            out.push({
              spanIndex: meta[b]!,
              baseTick: meta[b + 1]!,
              version: meta[b + 2]!,
              data: view,
            })
          }
          return out
        },

        dispose(): void {
          if (!alive) return
          alive = false
          if (scratchPtr !== 0) {
            api.bk_free_f64(scratchPtr, scratchCap)
            scratchPtr = 0
            scratchCap = 0
          }
          api.bk_drop(handle)
        },
      }
    },
  }
}

/** Pure TypeScript reference implementation matching `upstream/src/{book,heat_tiles}.rs`. */
export function createReferenceBookHeatEngine(
  tickSize: number,
  columnMs: number,
  maxSpans: number,
): BookHeatEngineHandle | null {
  if (!Number.isFinite(tickSize) || tickSize <= 0 || columnMs <= 0 || maxSpans <= 0) return null
  const bids = new Map<number, number>()
  const asks = new Map<number, number>()
  const tiles = new Map<string, { spanIndex: number; baseTick: number; version: number; data: Float32Array }>()

  return {
    applyDiffs(diffs: readonly DepthDiffInput[], clear = false): void {
      if (clear) {
        bids.clear()
        asks.clear()
      }
      for (const d of diffs) {
        const tick = Math.round(d.price / tickSize)
        const map = d.side > 0 ? bids : asks
        if (!Number.isFinite(d.qty) || d.qty <= 0) map.delete(tick)
        else map.set(tick, d.qty)
      }
    },

    writeHeatColumn(timeMs: number): readonly DirtyHeatTile[] {
      const bestBid = bids.size > 0 ? Math.max(...bids.keys()) : null
      const bestAsk = asks.size > 0 ? Math.min(...asks.keys()) : null
      const center = bestBid !== null && bestAsk !== null ? Math.trunc((bestBid + bestAsk) / 2) : (bestBid ?? bestAsk)
      if (center === null) return []

      const colAbs = Math.floor(timeMs / columnMs)
      const spanIndex = Math.floor(colAbs / HEAT_TILE_COLUMNS)
      const colInTile = ((colAbs % HEAT_TILE_COLUMNS) + HEAT_TILE_COLUMNS) % HEAT_TILE_COLUMNS
      const half = HEAT_ROWS / 2
      const loTick = center - half
      const hiTick = center + half - 1
      const loBand = Math.floor(loTick / HEAT_ROWS) * HEAT_ROWS
      const hiBand = Math.floor(hiTick / HEAT_ROWS) * HEAT_ROWS
      const dirty: DirtyHeatTile[] = []

      for (let band = loBand; band <= hiBand; band += HEAT_ROWS) {
        const key = `${spanIndex}:${band}`
        let tile = tiles.get(key)
        if (!tile) {
          const data = new Float32Array(HEAT_ROWS * HEAT_TILE_COLUMNS)
          data.fill(HEAT_UNWRITTEN)
          tile = { spanIndex, baseTick: band, version: 0, data }
          tiles.set(key, tile)
        }
        const rowStart = Math.max(0, loTick - band)
        const rowEnd = Math.min(HEAT_ROWS - 1, hiTick - band)
        for (let row = rowStart; row <= rowEnd; row++) {
          const tick = band + row
          tile.data[row * HEAT_TILE_COLUMNS + colInTile] = (bids.get(tick) ?? 0) + (asks.get(tick) ?? 0)
        }
        tile.version += 1
        dirty.push({
          spanIndex: tile.spanIndex,
          baseTick: tile.baseTick,
          version: tile.version,
          data: tile.data.slice(),
        })
      }
      return dirty
    },

    dispose(): void {
      bids.clear()
      asks.clear()
      tiles.clear()
    },
  }
}
