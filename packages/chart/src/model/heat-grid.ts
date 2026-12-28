// SPDX-License-Identifier: AGPL-3.0-only
// 盘口热力的数据：时间 × 价位的挂单量，切成一块块瓦片（GPU 那边一块瓦片一张纹理，追加一列只重传改了的那几块，
// 见 gpu/heatmap-layer.ts）。纯数据，不碰画法。
// - 列号是绝对的：第 n 列是 [n·columnMs, (n+1)·columnMs) 这段时间，历史与实时落在同一张格子上。
// - 价位是整数档（价格 ÷ 每档的价格，调用方按合并档位换算好）。
// - 瓦片按时间（每 HEAT_TILE_COLUMNS 列）和价位（每 HEAT_ROWS 档，从 0 档起对齐）两个方向切，像地图瓦片：价格走多远都有瓦片接着。
//   每列只记中间档上下各 HEAT_ROWS / 2 档（离盘口太远的挂单不画），所以一列最多落在两块瓦片里。
// 没写过的格子存 HEAT_UNWRITTEN（−1）：GPU 那边据此把没写过的格子留透明，露出下面那层（粗的历史），写过的哪怕是空的也盖住。
// 每列另记买一卖一（档），画买一卖一线用。

/** 一块瓦片几列。 */
export const HEAT_TILE_COLUMNS = 128
/** 一块瓦片几档；一列记中间档上下各一半。 */
export const HEAT_ROWS = 256
/** 没写过的格子的值。 */
export const HEAT_UNWRITTEN = -1
/** 同一段时间最多几块价位瓦片（价格一段时间里走过的范围）；再多的不建。 */
const MAX_BANDS = 8

export type HeatTile = {
  /** 第几段时间：覆盖第 index·HEAT_TILE_COLUMNS 列起的 HEAT_TILE_COLUMNS 列。 */
  index: number
  /** 第 0 行是哪一档（HEAT_ROWS 的整数倍）。 */
  base: number
  /** 挂单量，按行存：row * HEAT_TILE_COLUMNS + col；没写过的是 HEAT_UNWRITTEN。 */
  data: Float32Array
  /** 每改一次加一，GPU 那边按它判断要不要重传。 */
  version: number
}

/** 一段时间里每列的买一、卖一（档，NaN 表示没有）与写没写过。 */
type Columns = { bid: Float64Array; ask: Float64Array; written: Uint8Array; bands: Map<number, HeatTile> }

export class HeatGrid {
  private readonly spans = new Map<number, Columns>()
  /** 写过的最新一列；没写过是 null。 */
  latest: number | null = null
  /** 淘汰计数：只有最老 span 被删时递增，渲染层据此按需清理已淘汰瓦片。 */
  evictions = 0

  /** columnMs：一列多长（毫秒）；maxSpans：最多留几段时间（每段 HEAT_TILE_COLUMNS 列），多了丢最老的。 */
  readonly columnMs: number
  readonly maxSpans: number
  constructor(columnMs: number, maxSpans: number) {
    this.columnMs = columnMs
    this.maxSpans = maxSpans
  }

  columnOf(time: number): number {
    return Math.floor(time / this.columnMs)
  }

  timeOf(column: number): number {
    return column * this.columnMs
  }

  /** 这一列所在那段时间的价位瓦片。 */
  tilesAt(column: number): HeatTile[] {
    return [...(this.spans.get(Math.floor(column / HEAT_TILE_COLUMNS))?.bands.values() ?? [])]
  }

  /** 判断某瓦片是否仍在当前网格中（用于淘汰后按需清理 GPU 纹理）。 */
  hasTile(tile: HeatTile): boolean {
    const span = this.spans.get(tile.index)
    return span !== undefined && span.bands.get(Math.floor(tile.base / HEAT_ROWS)) === tile
  }

  /** 遍历落在 [fromColumn, toColumn] 闭区间内的瓦片：免去每帧全量 allTiles() 数组分配与 O(N log N) 排序。 */
  forEachVisibleTile(fromColumn: number, toColumn: number, visit: (tile: HeatTile) => void): void {
    const fromSpan = Math.floor(fromColumn / HEAT_TILE_COLUMNS)
    const toSpan = Math.floor(toColumn / HEAT_TILE_COLUMNS)
    if (toSpan - fromSpan <= this.spans.size) {
      for (let index = fromSpan; index <= toSpan; index++) {
        const span = this.spans.get(index)
        if (!span) continue
        for (const tile of span.bands.values()) visit(tile)
      }
      return
    }
    for (const [index, span] of this.spans) {
      if (index < fromSpan || index > toSpan) continue
      for (const tile of span.bands.values()) visit(tile)
    }
  }

  /** 所有瓦片，按时间、价位升序。 */
  allTiles(): HeatTile[] {
    return [...this.spans.values()]
      .flatMap((span) => [...span.bands.values()])
      .sort((a, b) => a.index - b.index || a.base - b.base)
  }

  /** 最老的、写过的那一列；没有是 null。 */
  earliest(): number | null {
    for (const index of [...this.spans.keys()].sort((a, b) => a - b)) {
      const col = this.spans.get(index)!.written.indexOf(1)
      if (col >= 0) return index * HEAT_TILE_COLUMNS + col
    }
    return null
  }

  /**
   * 写一列：这一刻的整本（档 → 量）与买一卖一，只记 center 上下各 HEAT_ROWS / 2 档。
   * merge 为假时这一段整个换掉；为真时每档取已有的与新来的较大的（几本并成一列，照「缩小时几列并一列，取最大量」），
   * 买一卖一取新来的。
   */
  write(
    column: number,
    levels: Iterable<readonly [number, number]>,
    bid: number | null,
    ask: number | null,
    center: number,
    merge = false,
  ): void {
    const index = Math.floor(column / HEAT_TILE_COLUMNS)
    const span = this.spanFor(index)
    if (!span) return
    const col = column - index * HEAT_TILE_COLUMNS
    const low = Math.round(center) - HEAT_ROWS / 2
    const high = low + HEAT_ROWS
    const keep = merge && span.written[col] === 1
    const touched: HeatTile[] = []
    for (let band = Math.floor(low / HEAT_ROWS); band * HEAT_ROWS < high; band += 1) {
      const tile = this.tileFor(span, index, band)
      if (!tile) continue
      touched.push(tile)
      const from = Math.max(low, tile.base) - tile.base
      const to = Math.min(high, tile.base + HEAT_ROWS) - tile.base
      for (let row = from; row < to; row += 1) {
        const at = row * HEAT_TILE_COLUMNS + col
        tile.data[at] = keep ? Math.max(0, tile.data[at]) : 0
      }
    }
    for (const [level, amount] of levels) {
      if (level < low || level >= high) continue
      const tile = span.bands.get(Math.floor(level / HEAT_ROWS))
      if (!tile) continue
      const at = (level - tile.base) * HEAT_TILE_COLUMNS + col
      tile.data[at] = keep ? Math.max(tile.data[at], amount) : amount
    }
    for (const tile of touched) tile.version += 1
    span.bid[col] = bid ?? Number.NaN
    span.ask[col] = ask ?? Number.NaN
    span.written[col] = 1
    if (this.latest === null || column > this.latest) this.latest = column
  }

  /**
   * 写一列空的（这一刻什么都没有）：已有瓦片里这一列回到 HEAT_UNWRITTEN，记成写过，不建新瓦片、不占瓦片名额。
   * 整列换写之前先调它，能把上一次落在别的瓦片里的那部分也清掉。
   */
  blank(column: number): void {
    const index = Math.floor(column / HEAT_TILE_COLUMNS)
    const span = this.spanFor(index)
    if (!span) return
    const col = column - index * HEAT_TILE_COLUMNS
    for (const tile of span.bands.values()) {
      for (let row = 0; row < HEAT_ROWS; row += 1) tile.data[row * HEAT_TILE_COLUMNS + col] = HEAT_UNWRITTEN
      tile.version += 1
    }
    span.bid[col] = Number.NaN
    span.ask[col] = Number.NaN
    span.written[col] = 1
    if (this.latest === null || column > this.latest) this.latest = column
  }

  /** 某列某档的量；没记就是 0。 */
  amount(column: number, level: number): number {
    const index = Math.floor(column / HEAT_TILE_COLUMNS)
    const tile = this.spans.get(index)?.bands.get(Math.floor(level / HEAT_ROWS))
    if (!tile) return 0
    return Math.max(0, tile.data[(level - tile.base) * HEAT_TILE_COLUMNS + (column - index * HEAT_TILE_COLUMNS)])
  }

  /** 某列写过没有。 */
  has(column: number): boolean {
    const index = Math.floor(column / HEAT_TILE_COLUMNS)
    return this.spans.get(index)?.written[column - index * HEAT_TILE_COLUMNS] === 1
  }

  /** 某列的买一、卖一（档）；没写过或没有是 null。 */
  quote(column: number): { bid: number | null; ask: number | null } {
    const index = Math.floor(column / HEAT_TILE_COLUMNS)
    const span = this.spans.get(index)
    const col = column - index * HEAT_TILE_COLUMNS
    if (!span || !span.written[col]) return { bid: null, ask: null }
    const value = (side: Float64Array) => (Number.isNaN(side[col]) ? null : side[col])
    return { bid: value(span.bid), ask: value(span.ask) }
  }

  /**
   * 一片区域（列 [c0, c1]、档 [l0, l1]）里非零格的百分位（0–100），用来定颜色的上下截断（照 ATAS Heatmap 的 Cut-off %）。
   * 格太多时按列等距抽样，最多取约 maxSamples 个值；没有非零格返回 null。
   */
  percentiles(
    c0: number,
    c1: number,
    l0: number,
    l1: number,
    ranks: readonly number[],
    maxSamples = 40_000,
  ): number[] | null {
    const columns = Math.max(0, c1 - c0 + 1)
    const levels = Math.max(0, l1 - l0 + 1)
    if (columns === 0 || levels === 0) return null
    const stride = Math.max(1, Math.ceil((columns * Math.min(levels, HEAT_ROWS * 2)) / maxSamples))
    const values: number[] = []
    for (let column = c0; column <= c1; column += stride) {
      const index = Math.floor(column / HEAT_TILE_COLUMNS)
      const span = this.spans.get(index)
      const col = column - index * HEAT_TILE_COLUMNS
      if (!span?.written[col]) continue
      for (const tile of span.bands.values()) {
        const from = Math.max(l0 - tile.base, 0)
        const to = Math.min(l1 - tile.base, HEAT_ROWS - 1)
        for (let row = from; row <= to; row += 1) {
          const value = tile.data[row * HEAT_TILE_COLUMNS + col]
          if (value > 0) values.push(value)
        }
      }
    }
    if (values.length === 0) return null
    const sorted = Float64Array.from(values).sort()
    return ranks.map(
      (rank) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((rank / 100) * (sorted.length - 1))))],
    )
  }

  /** 清空（换品种、换合并档位时）。 */
  clear(): void {
    this.spans.clear()
    this.latest = null
  }

  /** 这一段时间的列信息，没有就建；比留着的最老一段还老的不建（返回 undefined）。 */
  private spanFor(index: number): Columns | undefined {
    const existing = this.spans.get(index)
    if (existing) return existing
    if (this.spans.size >= this.maxSpans && index < Math.min(...this.spans.keys())) return undefined
    const span: Columns = {
      bid: new Float64Array(HEAT_TILE_COLUMNS).fill(Number.NaN),
      ask: new Float64Array(HEAT_TILE_COLUMNS).fill(Number.NaN),
      written: new Uint8Array(HEAT_TILE_COLUMNS),
      bands: new Map(),
    }
    this.spans.set(index, span)
    if (this.spans.size > this.maxSpans) {
      this.spans.delete(Math.min(...this.spans.keys()))
      this.evictions += 1
    }
    return span
  }

  private tileFor(span: Columns, index: number, band: number): HeatTile | undefined {
    const existing = span.bands.get(band)
    if (existing) return existing
    if (span.bands.size >= MAX_BANDS) return undefined
    const tile: HeatTile = {
      index,
      base: band * HEAT_ROWS,
      data: new Float32Array(HEAT_TILE_COLUMNS * HEAT_ROWS).fill(HEAT_UNWRITTEN),
      version: 0,
    }
    span.bands.set(band, tile)
    return tile
  }
}
