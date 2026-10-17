// SPDX-License-Identifier: AGPL-3.0-only
import { BUY_COLOR, SELL_COLOR } from './workload'

// DOM 梯子 + 磁带的负载：照市场深度与智能磁带的画法（Canvas2D，文字加条），每帧整屏重画、每帧都有新成交，
// 比真实面板（有变化才画）更重，量的是上限。左边约 60% 是六列梯子，右边是磁带。数据是确定的伪随机，不代表行情。

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

const LEVELS = 600
const TAPE = 200
const ROW = 20
const FONT = '12px sans-serif'
const TEXT = '#e6e7ea'
const MUTED = '#9a9ca3'
const BID_BAR = 'rgba(59, 130, 246, 0.45)'
const ASK_BAR = 'rgba(240, 138, 36, 0.45)'

function mulberry32(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Print = { price: number; size: number; buy: boolean; time: number }

export class LadderData {
  readonly bids = new Float64Array(LEVELS)
  readonly asks = new Float64Array(LEVELS)
  readonly buys = new Float64Array(LEVELS)
  readonly sells = new Float64Array(LEVELS)
  readonly tape: Print[] = []
  /** 买一所在的价位。 */
  mid = LEVELS / 2
  private readonly random: () => number
  private clock = 0

  constructor(seed: number) {
    this.random = mulberry32(seed)
    for (let level = 0; level < LEVELS; level += 1) this.reseat(level)
    for (let i = 0; i < TAPE; i += 1) this.step()
  }

  private reseat(level: number) {
    const size = 0.2 + 5 * this.random() ** 3
    this.bids[level] = level <= this.mid ? size : 0
    this.asks[level] = level > this.mid ? size : 0
  }

  /** 推进一步：买一走一点、附近的挂单变一变、来 1–3 笔成交。 */
  step() {
    this.clock += 16
    const move = this.random() < 0.1 ? (this.random() < 0.5 ? -1 : 1) : 0
    this.mid = Math.min(LEVELS - 60, Math.max(60, this.mid + move))
    for (let i = 0; i < 24; i += 1) this.reseat(this.mid - 12 + i)
    const count = 1 + Math.floor(this.random() * 3)
    for (let i = 0; i < count; i += 1) {
      const buy = this.random() < 0.5
      const level = buy ? this.mid + 1 : this.mid
      const size = 0.01 + 2 * this.random() ** 4
      if (buy) this.buys[level] += size
      else this.sells[level] += size
      this.tape.unshift({ price: 100_000 + level * 0.1, size, buy, time: this.clock })
    }
    if (this.tape.length > TAPE) this.tape.length = TAPE
  }
}

const COLUMNS = 6
const LADDER_SHARE = 0.62

function text(g: Ctx2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string) {
  g.textAlign = align
  g.fillStyle = color
  g.fillText(value, x, y)
}

/** 画一屏：坐标是 CSS 像素，调用方先按设备像素比缩放好。 */
export function drawLadder(g: Ctx2D, data: LadderData, width: number, height: number) {
  g.fillStyle = '#0e0f12'
  g.fillRect(0, 0, width, height)
  g.font = FONT
  g.textBaseline = 'middle'
  const rows = Math.ceil(height / ROW)
  const ladder = width * LADDER_SHARE
  const span = ladder / COLUMNS
  const top = data.mid + Math.floor(rows / 2)
  let depth = 0
  for (let row = 0; row < rows; row += 1) {
    const level = top - row
    depth = Math.max(depth, data.bids[level] ?? 0, data.asks[level] ?? 0)
  }
  for (let row = 0; row < rows; row += 1) {
    const level = top - row
    const y = row * ROW
    const mid = y + ROW / 2
    const bid = data.bids[level] ?? 0
    const ask = data.asks[level] ?? 0
    if (bid > 0) {
      const bar = (bid / depth) * span
      g.fillStyle = BID_BAR
      g.fillRect(span - bar, y + 1, bar, ROW - 2)
      text(g, bid.toFixed(3), span * 0.9, mid, 'right', TEXT)
    }
    text(
      g,
      data.buys[level] ? data.buys[level].toFixed(3) : '-',
      span * 1.5,
      mid,
      'center',
      data.buys[level] ? BUY_COLOR : MUTED,
    )
    text(g, (100_000 + level * 0.1).toFixed(1), span * 2.5, mid, 'center', level === data.mid ? TEXT : MUTED)
    text(
      g,
      data.sells[level] ? data.sells[level].toFixed(3) : '-',
      span * 3.5,
      mid,
      'center',
      data.sells[level] ? SELL_COLOR : MUTED,
    )
    if (ask > 0) {
      const bar = (ask / depth) * span
      g.fillStyle = ASK_BAR
      g.fillRect(span * 4, y + 1, bar, ROW - 2)
      text(g, ask.toFixed(3), span * 4.9, mid, 'right', TEXT)
    }
    const delta = data.buys[level] - data.sells[level]
    text(
      g,
      delta ? delta.toFixed(3) : '-',
      span * 5.5,
      mid,
      'center',
      delta > 0 ? BUY_COLOR : delta < 0 ? SELL_COLOR : MUTED,
    )
  }
  const tapeLeft = ladder + 8
  const tapeWidth = width - tapeLeft - 8
  for (let row = 0; row < Math.min(rows, data.tape.length); row += 1) {
    const print = data.tape[row]
    const y = row * ROW
    const mid = y + ROW / 2
    const color = print.buy ? BUY_COLOR : SELL_COLOR
    g.fillStyle = color
    g.fillRect(tapeLeft, y + 3, Math.max(2, print.size * 12), ROW - 6)
    text(g, print.price.toFixed(1), tapeLeft + 32, mid, 'left', color)
    text(g, print.size.toFixed(4), tapeLeft + tapeWidth * 0.7, mid, 'right', TEXT)
    text(g, String(print.time), tapeLeft + tapeWidth, mid, 'right', MUTED)
  }
}
