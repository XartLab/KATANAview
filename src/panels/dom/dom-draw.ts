// SPDX-License-Identifier: AGPL-3.0-only
import { layoutColumns, type LaidColumn } from '../kit/column-layout'
import type { Context2D } from '../kit/paint-protocol'
import type { ColumnState } from '../kit/types'
import { formatAmount, formatDelta, heat, type DomRow } from './dom-model'

// 市场深度的画法：Canvas2D，一次把看得见的行画完。版式照 OpenMarket 的 Order Book DOM 截图（2026-10-06 读自其用户指南）：
// - 六列等宽；卖单在买一上方、条贴着 Asks 列左边往右长；买单在下方、条贴着 Bids 列右边往左长；数字压在条上、右对齐到列宽 60% 处。
// - Buys 的底条从左往右、Sells 从右往左，20% 不透明度；Buys / Sells / Delta 没数时写「-」，Bids / Asks 没数时空着。
// - 买一那一行价格加粗放大，上下各一条亮线。
// 颜色全部来自 CSS 变量（design/tokens.json），换主题、换外观不用改这里。

/** 行高（CSS 像素）。 */
export const ROW_HEIGHT = 20

export type DomColumnId = 'bids' | 'buys' | 'price' | 'sells' | 'asks' | 'delta'
export const DOM_COLUMN_IDS: readonly DomColumnId[] = ['bids', 'buys', 'price', 'sells', 'asks', 'delta']

export type DomColumn = LaidColumn<DomColumnId>

/** 列宽按各列的宽度设置成比例铺满（照 OpenMarket 默认六列等宽）。 */
export const layoutDomColumns = (columns: readonly ColumnState[], width: number): DomColumn[] =>
  layoutColumns(columns, width, DOM_COLUMN_IDS)

export type DomTheme = 'katana' | 'ocean'

export type DomPalette = {
  text: string
  price: string
  muted: string
  bestLine: string
  buys: string
  sells: string
  bidRamp: string[]
  askRamp: string[]
  /** 热力条的不透明度。 */
  barAlpha: number
}

const css = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim()

/** 从元素上读主题对应的颜色。KATANA 主题用 tokens 里给 DOM 定的买卖色阶；Ocean 照 OpenMarket 截图的紫 → 黄。 */
export function readPalette(element: Element, theme: DomTheme): DomPalette {
  const style = getComputedStyle(element)
  const base = {
    text: css(style, '--ink-100'),
    price: css(style, '--ink-200'),
    muted: css(style, '--ink-400'),
    bestLine: css(style, '--ink-200'),
  }
  if (theme === 'ocean') {
    const ramp = ['100', '200', '300', '400', '500'].map((step) => css(style, `--dom-ocean-${step}`))
    return {
      ...base,
      buys: css(style, '--pnl-up'),
      sells: css(style, '--pnl-down'),
      bidRamp: ramp,
      askRamp: ramp,
      barAlpha: 0.8,
    }
  }
  return {
    ...base,
    buys: css(style, '--bid'),
    sells: css(style, '--ask'),
    bidRamp: [css(style, '--bid-100'), css(style, '--bid-200'), css(style, '--bid')],
    askRamp: [css(style, '--ask-100'), css(style, '--ask-200'), css(style, '--ask')],
    barAlpha: 1,
  }
}

function parseHex(color: string): [number, number, number] {
  const hex = color.replace('#', '')
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex
  const value = Number.parseInt(full.slice(0, 6), 16)
  return Number.isNaN(value) ? [128, 128, 128] : [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** 色阶上取 t（0–1）处的颜色，相邻两档之间线性插值。 */
export function rampColor(ramp: readonly string[], t: number, alpha = 1): string {
  if (ramp.length === 0) return 'transparent'
  const at = Math.min(1, Math.max(0, t)) * (ramp.length - 1)
  const low = Math.floor(at)
  const high = Math.min(ramp.length - 1, low + 1)
  const f = at - low
  const a = parseHex(ramp[low])
  const b = parseHex(ramp[high])
  const mix = (i: number) => Math.round(a[i] + (b[i] - a[i]) * f)
  return `rgba(${mix(0)}, ${mix(1)}, ${mix(2)}, ${alpha})`
}

export type DrawOptions = {
  width: number
  height: number
  rowHeight: number
  palette: DomPalette
  sensitivity: number
  decimals: number
  font: string
}

/** 画一屏。坐标是 CSS 像素，调用方先按设备像素比缩放好。 */
export function drawDom(
  g: Context2D,
  rows: readonly DomRow[],
  columns: readonly DomColumn[],
  options: DrawOptions,
): void {
  const { width, height, rowHeight, palette, sensitivity, decimals, font } = options
  g.clearRect(0, 0, width, height)
  let depth = 0
  let flow = 0
  for (const row of rows) {
    depth = Math.max(depth, row.bid ?? 0, row.ask ?? 0)
    flow = Math.max(flow, row.buys ?? 0, row.sells ?? 0)
  }
  g.textBaseline = 'middle'
  rows.forEach((row, index) => {
    const y = index * rowHeight
    const mid = y + rowHeight / 2
    for (const column of columns) {
      const { x, width: span } = column
      const textAt = x + span * 0.6
      switch (column.id) {
        case 'bids':
        case 'asks': {
          const value = column.id === 'bids' ? row.bid : row.ask
          if (value === null) break
          const bar = depth > 0 ? (value / depth) * span : 0
          g.fillStyle = rampColor(
            column.id === 'bids' ? palette.bidRamp : palette.askRamp,
            heat(value, depth, sensitivity),
            palette.barAlpha,
          )
          g.fillRect(column.id === 'bids' ? x + span - bar : x, y + 1, bar, rowHeight - 2)
          text(g, formatAmount(value), textAt, mid, 'right', palette.text, font)
          break
        }
        case 'buys':
        case 'sells': {
          const value = column.id === 'buys' ? row.buys : row.sells
          const color = column.id === 'buys' ? palette.buys : palette.sells
          if (value === null) {
            text(g, '-', x + span / 2, mid, 'center', palette.muted, font)
            break
          }
          const bar = flow > 0 ? (value / flow) * span : 0
          g.globalAlpha = 0.2
          g.fillStyle = color
          g.fillRect(column.id === 'buys' ? x : x + span - bar, y + 1, bar, rowHeight - 2)
          g.globalAlpha = 1
          text(g, formatAmount(value), x + span / 2, mid, 'center', color, font)
          break
        }
        case 'price':
          text(
            g,
            row.price.toFixed(decimals),
            x + span / 2,
            mid,
            'center',
            row.best ? palette.text : palette.price,
            row.best ? `600 ${scaleFont(font, 1.17)}` : font,
          )
          break
        case 'delta':
          if (row.delta === null) text(g, '-', x + span / 2, mid, 'center', palette.muted, font)
          else
            text(
              g,
              formatDelta(row.delta),
              x + span / 2,
              mid,
              'center',
              row.delta > 0 ? palette.buys : row.delta < 0 ? palette.sells : palette.muted,
              font,
            )
          break
      }
    }
    if (row.best) {
      g.fillStyle = palette.bestLine
      g.fillRect(0, y, width, 1)
      g.fillRect(0, y + rowHeight - 1, width, 1)
    }
  })
}

function text(g: Context2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string, font: string) {
  g.font = font
  g.textAlign = align
  g.fillStyle = color
  g.fillText(value, x, y)
}

/** "12px Inter" → 字号乘以 factor。 */
function scaleFont(font: string, factor: number): string {
  return font.replace(/(\d+(?:\.\d+)?)px/, (_, size: string) => `${Math.round(Number(size) * factor)}px`)
}
