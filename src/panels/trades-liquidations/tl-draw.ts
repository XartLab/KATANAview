// SPDX-License-Identifier: AGPL-3.0-only
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatQuantity, type SizeFormat } from '@katana-ui/react/quant/format'
import { agoText, bpsText, type FlowRow, type FlowSection } from './tl-model'

// 成交与强平一段的画法：Canvas2D，最新的在最上面。照 OpenMarket 的 Trade & Liquidations（2026-10-09 读自其用户指南）：
// - 一行六列：方向箭头、交易所标志、价格（后面跟一个小的 bps 差）、金额、多久以前。
// - 整行按方向着色，买绿卖红；强平反过来（空头被强平是红行、向下箭头，多头被强平是绿行、向上箭头）。
//   OpenMarket 在交易所标志上叠一个多空角标说被强平的是哪边；角标里的字太小、中文看不清，我们在价格后面写「多头」「空头」，
//   放在成交写 bps 差的那个位置。
// - 底色按档位一档比一档浓（OpenMarket 只说随金额变深，几档多浓是我们定的）；最后一档行高 1.6 倍、字加粗。

export type FlowPalette = {
  text: string
  muted: string
  buy: string
  sell: string
  neutral: string
  mark: string
  markText: string
  altRow: string | null
}

/** 主题色加上设置里改的买卖色（空串用主题色）。read 按 CSS 变量名取主题色。 */
export function flowPalette(
  read: (name: string) => string,
  colors: { buy: string; sell: string },
  altRow: string,
): FlowPalette {
  return {
    text: read('--ink-100'),
    muted: read('--ink-300'),
    neutral: read('--ink-200'),
    buy: colors.buy || read('--pnl-up'),
    sell: colors.sell || read('--pnl-down'),
    mark: read('--bg-400'),
    markText: read('--ink-200'),
    altRow: altRow || null,
  }
}

export type FlowDrawOptions = {
  section: FlowSection
  width: number
  height: number
  rowHeight: number
  palette: FlowPalette
  /** 字体族（不带字号）。 */
  family: string
  fontSize: number
  decimals: number
  size: SizeFormat
  /** 交易所标志上的字（目录里交易所的 mark，例：BN、模）。 */
  venueMark: string
  /** 强平行价格后面的小字（被强平的是哪边）：Worker 里不翻译，主线程按界面语言给。 */
  sideNames: { long: string; short: string }
  now: number
}

/** 四档底色有多浓。 */
export const TIER_ALPHA = [0, 0.1, 0.18, 0.3, 0.45] as const
/** 最后一档（whale）的行高倍数。 */
export const WHALE_HEIGHT = 1.6
const PAD = 8
const ARROW = 14
const MARK = 18
const AMOUNT = 64
const TIME = 36

/** 一行的高度：最后一档加高。 */
export const rowHeightOf = (row: FlowRow, rowHeight: number) =>
  row.tier >= 4 ? Math.round(rowHeight * WHALE_HEIGHT) : rowHeight

/** 这一行的颜色与箭头方向：成交按主动方，强平反过来（照 OpenMarket）。 */
export function rowLook(row: FlowRow, section: FlowSection): { up: boolean | null; side: 'buy' | 'sell' | null } {
  if (row.side === 'unknown') return { up: null, side: null }
  const buy = section === 'trades' ? row.side === 'buy' : row.side === 'sell'
  return { up: buy, side: buy ? 'buy' : 'sell' }
}

export function drawFlow(g: Context2D, rows: readonly FlowRow[], options: FlowDrawOptions): void {
  const { section, width, height, rowHeight, palette, family, fontSize, decimals, size, venueMark, sideNames, now } =
    options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  let y = 0
  for (let index = 0; index < rows.length && y < height; index++) {
    const row = rows[index]
    const tall = rowHeightOf(row, rowHeight)
    const mid = y + tall / 2
    if (palette.altRow && index % 2 === 1) {
      g.fillStyle = palette.altRow
      g.fillRect(0, y, width, tall)
    }
    const look = rowLook(row, section)
    const color = look.side === 'buy' ? palette.buy : look.side === 'sell' ? palette.sell : palette.neutral
    g.globalAlpha = TIER_ALPHA[Math.min(row.tier, 4)]
    g.fillStyle = color
    g.fillRect(0, y, width, tall)
    g.globalAlpha = 1
    const whale = row.tier >= 4
    const face = whale ? `600 ${fontSize + 2}px ${family}` : `${fontSize}px ${family}`
    let x = PAD
    if (look.up !== null) arrow(g, x + ARROW / 2 - 1, mid, look.up, color)
    x += ARROW
    venue(g, x, mid, venueMark, palette, fontSize, family)
    x += MARK + 6
    const price = row.price.toFixed(decimals)
    text(g, price, x, mid, 'left', palette.text, face)
    // 价格右上角的小字：成交是 bps 差（照 OpenMarket），强平是被强平的那一边。
    const note =
      section === 'trades'
        ? bpsText(row.bps) && { value: bpsText(row.bps)!, color: (row.bps ?? 0) > 0 ? palette.buy : palette.sell }
        : row.side === 'unknown'
          ? null
          : { value: row.side === 'sell' ? sideNames.long : sideNames.short, color }
    const right = width - PAD
    if (note) {
      g.font = face
      const after = x + g.measureText(price).width + 4
      if (after + 40 < right - TIME - AMOUNT)
        text(g, note.value, after, mid - tall / 4, 'left', note.color, `${Math.max(9, fontSize - 2)}px ${family}`)
    }
    text(g, formatQuantity(row.notional, 'usd', size), right - TIME, mid, 'right', palette.text, face)
    text(g, agoText(Math.max(0, now - row.time)), right, mid, 'right', palette.muted, `${fontSize}px ${family}`)
    y += tall
  }
}

/** 实心三角箭头。 */
function arrow(g: Context2D, cx: number, cy: number, up: boolean, color: string) {
  const half = 4
  g.fillStyle = color
  g.beginPath()
  if (up) {
    g.moveTo(cx - half, cy + 3)
    g.lineTo(cx + half, cy + 3)
    g.lineTo(cx, cy - 4)
  } else {
    g.moveTo(cx - half, cy - 3)
    g.lineTo(cx + half, cy - 3)
    g.lineTo(cx, cy + 4)
  }
  g.closePath()
  g.fill()
}

/** 交易所标志：圆角方块里写交易所的 mark。 */
function venue(
  g: Context2D,
  x: number,
  cy: number,
  mark: string,
  palette: FlowPalette,
  fontSize: number,
  family: string,
) {
  g.fillStyle = palette.mark
  g.beginPath()
  g.roundRect(x, cy - MARK / 2, MARK, MARK, 4)
  g.fill()
  text(g, mark, x + MARK / 2, cy + 0.5, 'center', palette.markText, `600 ${Math.max(8, fontSize - 3)}px ${family}`)
}

function text(g: Context2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string, font: string) {
  g.font = font
  g.textAlign = align
  g.fillStyle = color
  g.fillText(value, x, y)
}
