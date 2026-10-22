// SPDX-License-Identifier: AGPL-3.0-only
// GPU 技术验证的负载：每个面板一张盘口热力（时间 × 价位的强度）加一批成交气泡。数据是确定的伪随机，只为量画图的开销，
// 不代表行情。所有画法拿同一份数据、同一套视图参数，差别只在怎么画。

/** 热力的列数（时间片，环形缓冲）与行数（价位）。 */
export const COLS = 1200
export const ROWS = 600
/** 同屏看到的列数与行数：横向放大一点、纵向只看中间一段，跟真实使用时差不多。 */
export const VIEW_COLS = 900
export const VIEW_ROWS = 400
/** 每个面板的气泡数（分布在整个环里，同屏约 400 个）。 */
export const BUBBLES = 540
/** 多久追加一列（毫秒）。 */
export const APPEND_MS = 250
/** 舞台大小（CSS 像素），面板按网格分。 */
export const STAGE = { width: 1600, height: 900 }

export type Rect = { x: number; y: number; width: number; height: number }

/** n 个面板在舞台上的位置（左上角原点）。 */
export function layout(count: number): Rect[] {
  const columns = count === 1 ? 1 : count === 4 ? 2 : 4
  const rows = Math.ceil(count / columns)
  const width = STAGE.width / columns
  const height = STAGE.height / rows
  return Array.from({ length: count }, (_, index) => ({
    x: (index % columns) * width,
    y: Math.floor(index / columns) * height,
    width,
    height,
  }))
}

function mulberry32(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Bubble = { col: number; row: number; radius: number; buy: boolean }

/**
 * 一个面板的数据。heat 按行存（row * COLS + col，第 0 行是最低价）；列是环形的：最新一列在 head - 1，
 * 绝对列号 n 存在 n % COLS。
 */
export class PanelData {
  readonly heat = new Uint8Array(COLS * ROWS)
  readonly bubbles: Bubble[] = []
  /** 已经写了多少列（绝对列号，下一列写在 head）。 */
  head = 0
  private readonly random: () => number
  private mid = ROWS / 2
  private walls: { row: number; strength: number; until: number }[] = []

  constructor(seed: number) {
    this.random = mulberry32(seed)
    for (let i = 0; i < COLS; i += 1) this.append()
    for (let i = 0; i < BUBBLES; i += 1)
      this.bubbles.push(this.bubble(this.head - COLS + Math.floor(this.random() * COLS)))
  }

  /** 追加一列，返回它在环里的位置。顺带把滚出环的气泡挪到新列上（返回挪了哪些）。 */
  append(): { slot: number; moved: number[] } {
    const col = this.head
    const slot = col % COLS
    this.mid = Math.min(ROWS - 120, Math.max(120, this.mid + (this.random() - 0.5) * 6))
    if (this.random() < 0.02)
      this.walls.push({
        row: Math.floor(this.mid + (this.random() - 0.5) * 300),
        strength: 180 + this.random() * 75,
        until: col + 100 + Math.floor(this.random() * 400),
      })
    for (let row = 0; row < ROWS; row += 1) {
      const distance = Math.abs(row - this.mid)
      const base = 150 * Math.exp(-distance / 90) * (0.5 + this.random())
      this.heat[row * COLS + slot] = Math.min(255, base)
    }
    this.walls = this.walls.filter((wall) => wall.until > col)
    for (const wall of this.walls)
      if (wall.row >= 0 && wall.row < ROWS) this.heat[wall.row * COLS + slot] = wall.strength
    this.head = col + 1
    const moved: number[] = []
    this.bubbles.forEach((bubble, index) => {
      if (bubble.col >= this.head - COLS) return
      this.bubbles[index] = this.bubble(col)
      moved.push(index)
    })
    return { slot, moved }
  }

  private bubble(col: number): Bubble {
    return {
      col,
      row: this.mid + (this.random() - 0.5) * 160,
      radius: 2 + 10 * this.random() ** 3,
      buy: this.random() < 0.5,
    }
  }
}

/** 视图：最左边那一列的绝对列号（可以带小数）与最下面那一行。每帧平移一点，模拟拖动。 */
export function view(data: PanelData, time: number): { left: number; bottom: number } {
  const swing = 100 + 100 * Math.sin((time / 3000) * 2 * Math.PI)
  return { left: data.head - VIEW_COLS - swing, bottom: 100 }
}

/** 强度 → 颜色（RGBA，256 档）：暗蓝 → 青 → 黄 → 白，跟常见的盘口热力差不多。 */
export function colormap(): Uint8Array {
  const stops = [
    [0, 10, 12, 20],
    [0.25, 20, 40, 110],
    [0.5, 20, 160, 190],
    [0.75, 240, 210, 60],
    [1, 255, 255, 240],
  ]
  const out = new Uint8Array(256 * 4)
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255
    let k = 0
    while (k < stops.length - 2 && t > stops[k + 1][0]) k += 1
    const [t0, r0, g0, b0] = stops[k]
    const [t1, r1, g1, b1] = stops[k + 1]
    const f = (t - t0) / (t1 - t0)
    out.set([r0 + (r1 - r0) * f, g0 + (g1 - g0) * f, b0 + (b1 - b0) * f, 255], i * 4)
  }
  return out
}

export const BUY_COLOR = '#22c55e'
export const SELL_COLOR = '#ef4444'
