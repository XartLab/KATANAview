// SPDX-License-Identifier: AGPL-3.0-only
import { layoutColumns, type LaidColumn } from '../kit/column-layout'
import { blend, legibleInk, opposite, parseColor, type Rgb } from '../kit/legible-ink'
import type { Context2D } from '../kit/paint-protocol'
import type { ColumnState } from '../kit/types'
import { formatAmount, formatDelta, heat, type AmountFormat, type DomRow, type FlowMode } from './dom-model'
import { CANCEL_ZONE } from './dom-orders'
import { levelPnl, positionIndex, type DomPosition } from './dom-position'

// 市场深度的画法：Canvas2D，一次把看得见的行画完。版式照 OpenMarket 的 Order Book DOM 截图（2026-10-06 读自其用户指南）：
// - 六列等宽；卖单在买一上方、条贴着 Asks 列左边往右长；买单在下方、条贴着 Bids 列右边往左长；数字压在条上、右对齐到列宽 60% 处。
// - Buys 的底条从左往右、Sells 从右往左，20% 不透明度；Buys / Sells / Delta 没数时写「-」，Bids / Asks 没数时空着。
// - 买一那一行价格加粗放大，上下各一条亮线。
// ATAS Smart DOM 多出来的列（2026-10-22 照其知识库的列清单补）：成交量（主动买 + 主动卖）、最新成交、挂单增减；
// 成交列可以只画直方或只写数字，中间那一行上沿可以画一条中心线。
// 增减与成交列照 ATAS 7.0.10 的 Combined Changes + Trades（更新日志，对齐表 CL-7010）：左半格挂单净增减（只算撤单），右半格这一价的成交量。
// 颜色全部来自 CSS 变量（@katana-ui/tokens 的 tokens.json），换主题、换外观不用改这里。
// 数字和「-」按它压着的底色选字色，对比度 ≥ 4.5:1（#473，WCAG 1.4.3）：色条的底色是随热度算出来的，没法在 CSS 里定死，见 barredText。

/** 行高（CSS 像素）。 */
export const ROW_HEIGHT = 20

/** 价格列里最新成交标记（左边竖条）的宽（CSS 像素）。 */
export const LAST_MARK_WIDTH = 3

export type DomColumnId =
  | 'bids'
  | 'buys'
  | 'price'
  | 'sells'
  | 'asks'
  | 'delta'
  | 'volume'
  | 'last'
  | 'changes'
  | 'mine'
  | 'combined'
  | 'inside'
  | 'above'
  | 'below'
  | 'pnl'
export const DOM_COLUMN_IDS: readonly DomColumnId[] = [
  'bids',
  'buys',
  'price',
  'sells',
  'asks',
  'delta',
  'mine',
  'volume',
  'last',
  'changes',
  'combined',
  'inside',
  'above',
  'below',
  'pnl',
]

/** 成交列（主动买、主动卖、成交量）画什么：直方加数字、只画直方、只写数字（ATAS 直方轮廓的 histogram / numbers）。 */
export type FlowDisplay = 'both' | 'bar' | 'number'

export type DomColumn = LaidColumn<DomColumnId>

/** 列宽按各列的宽度设置成比例铺满（照 OpenMarket 默认六列等宽）。 */
export const layoutDomColumns = (columns: readonly ColumnState[], width: number): DomColumn[] =>
  layoutColumns(columns, width, DOM_COLUMN_IDS)

export type DomTheme = 'katana' | 'ocean'

export type DomPalette = {
  text: string
  price: string
  muted: string
  /** 画布后面的底色（算色条上、色条外的字对比度用）。 */
  background: string
  bestLine: string
  buys: string
  sells: string
  bidRamp: string[]
  askRamp: string[]
  /** 热力条的不透明度。 */
  barAlpha: number
  /** 持仓标记的颜色、盈亏列的涨跌色（#1732 F8）；不给用正文色与买卖色。 */
  position?: string
  /** 价位标记里告警的颜色（#741）：同图上告警线（--signal-amber，设置里改过线色时由主线程换成那个色）。 */
  alert?: string
  up?: string
  down?: string
}

const css = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim()

/** 从元素上读主题对应的颜色。KATANA 主题用 tokens 里给 DOM 定的买卖色阶；Ocean 照 OpenMarket 截图的紫 → 黄。 */
export function readPalette(element: Element, theme: DomTheme): DomPalette {
  const style = getComputedStyle(element)
  const base = {
    text: css(style, '--ink-100'),
    price: css(style, '--ink-200'),
    muted: css(style, '--ink-300'),
    background: css(style, '--bg-100'),
    bestLine: css(style, '--ink-200'),
    // 持仓用图上持仓线同一个色（--signal-blue），盈亏用涨跌色（不是买卖色）
    position: css(style, '--signal-blue'),
    alert: css(style, '--signal-amber'),
    up: css(style, '--pnl-up'),
    down: css(style, '--pnl-down'),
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

/** 色阶上取 t（0–1）处的颜色（相邻两档之间线性插值）。 */
function rampRgb(ramp: readonly string[], t: number): Rgb {
  const at = Math.min(1, Math.max(0, t)) * (ramp.length - 1)
  const low = Math.floor(at)
  const high = Math.min(ramp.length - 1, low + 1)
  const f = at - low
  const a = parseColor(ramp[low]!) ?? [128, 128, 128]
  const b = parseColor(ramp[high]!) ?? [128, 128, 128]
  return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * f)) as unknown as Rgb
}

/** 色阶上取 t（0–1）处的颜色，相邻两档之间线性插值。 */
export function rampColor(ramp: readonly string[], t: number, alpha = 1): string {
  if (ramp.length === 0) return 'transparent'
  const [r, g, b] = rampRgb(ramp, t)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export type DrawOptions = {
  width: number
  height: number
  rowHeight: number
  palette: DomPalette
  sensitivity: number
  decimals: number
  font: string
  flow?: FlowMode
  flowDisplay?: FlowDisplay
  format?: AmountFormat
  /** 中心线：画在第 row 行的上沿；不给不画。 */
  center?: (CenterLine & { row: number }) | null
  /** 指针停着的那一档（序号）：整行淡淡提亮，让悬停读数指的是哪一档看得见；能点价下单时由 trade.hover 画，这里是 null。 */
  hoverRow?: number | null
  /** 点价下单（#1700）：指针停在哪一档（整行淡淡提亮）、正在拖的委托（原位变淡）与拖到的那一档（画一个虚边的影子）。 */
  trade?: {
    hover: number | null
    dragging: ReadonlySet<string>
    ghost: { index: number; qty: number; buy: boolean } | null
  } | null
  /** 盘口这个品种上的持仓（#1732 F8）：价格列标开仓均价那一档，「盈亏」列写每一档平仓的浮盈；没有是 null。 */
  position?: (DomPosition & { tick: number; step: number }) | null
  /**
   * 同品种的价位（#741）：告警与图上的水平线、水平射线，按档位序号给，颜色已解析好；价格列那一档在价格两边画一条细横线，
   * 右边空出来的地方写标签（放不下就截短，再放不下只画线）。只读，不能拖也不能删。
   */
  levels?: readonly DomLevelMark[]
}

/** 价格列里的一条价位标记：index 是档位序号（同 DomRow.index）。 */
export type DomLevelMark = { index: number; color: string; label: string }

/** 中心线（ATAS 的 Center Line：Show / Width / Color）；颜色空串用主题的次要文字色。 */
export type CenterLine = { width: number; color: string }

/** 画一屏。坐标是 CSS 像素，调用方先按设备像素比缩放好。 */
export function drawDom(
  g: Context2D,
  rows: readonly DomRow[],
  columns: readonly DomColumn[],
  options: DrawOptions,
): void {
  const { width, height, rowHeight, palette, sensitivity, decimals, font } = options
  const display = options.flowDisplay ?? 'both'
  const amountFormat = options.format
  // 笔数是整数，不写小数。
  const flowFormat =
    options.flow === 'count' && (amountFormat?.digits ?? -1) < 0
      ? { abbreviate: amountFormat?.abbreviate ?? true, digits: 0 }
      : amountFormat
  g.clearRect(0, 0, width, height)
  // 量条的长度按 bid / ask（累计模式下是累计值）；热度色按单档量，累计模式里也是。
  let depth = 0
  let levelMax = 0
  let flow = 0
  let volume = 0
  for (const row of rows) {
    depth = Math.max(depth, row.bid ?? 0, row.ask ?? 0)
    levelMax = Math.max(levelMax, row.bidLevel ?? 0, row.askLevel ?? 0)
    flow = Math.max(flow, row.buys ?? 0, row.sells ?? 0)
    volume = Math.max(volume, row.volume ?? 0)
  }
  g.textBaseline = 'middle'
  const below: Rgb = parseColor(palette.background) ?? [0, 0, 0]
  const position = options.position ?? null
  const held = position ? positionIndex(position, position.tick, position.step) : null
  const levels = new Map<number, DomLevelMark[]>()
  for (const level of options.levels ?? []) levels.set(level.index, [...(levels.get(level.index) ?? []), level])
  rows.forEach((row, index) => {
    const y = index * rowHeight
    const mid = y + rowHeight / 2
    if ((options.trade && options.trade.hover === row.index) || options.hoverRow === row.index) {
      g.globalAlpha = 0.1
      g.fillStyle = palette.text
      g.fillRect(0, y, width, rowHeight)
      g.globalAlpha = 1
    }
    for (const column of columns) {
      const { x, width: span } = column
      const textAt = x + span * 0.6
      switch (column.id) {
        case 'bids':
        case 'asks': {
          const value = column.id === 'bids' ? row.bid : row.ask
          if (value === null) break
          const bar = depth > 0 ? (value / depth) * span : 0
          const ramp = column.id === 'bids' ? palette.bidRamp : palette.askRamp
          const heated = heat(column.id === 'bids' ? (row.bidLevel ?? 0) : (row.askLevel ?? 0), levelMax, sensitivity)
          g.fillStyle = rampColor(ramp, heated, palette.barAlpha)
          const left = column.id === 'bids' ? x + span - bar : x
          g.fillRect(left, y + 1, bar, rowHeight - 2)
          // 色条叠在画布后面的底色上：字压着的是叠好之后的颜色（below）。
          barredText(g, formatAmount(value, amountFormat), textAt, mid, 'right', palette.text, font, below, {
            left,
            right: left + bar,
            color: blend(rampRgb(ramp, heated), palette.barAlpha, below),
          })
          break
        }
        case 'buys':
        case 'sells':
        case 'volume': {
          const value = column.id === 'buys' ? row.buys : column.id === 'sells' ? row.sells : row.volume
          const color = column.id === 'buys' ? palette.buys : column.id === 'sells' ? palette.sells : palette.text
          if (value === null) {
            if (display !== 'bar') barredText(g, '-', x + span / 2, mid, 'center', palette.muted, font, below, null)
            break
          }
          const max = column.id === 'volume' ? volume : flow
          const bar = display !== 'number' && max > 0 ? (value / max) * span : 0
          const left = column.id === 'sells' ? x + span - bar : x
          if (bar > 0) {
            g.globalAlpha = 0.2
            g.fillStyle = color
            g.fillRect(left, y + 1, bar, rowHeight - 2)
            g.globalAlpha = 1
          }
          if (display !== 'bar')
            barredText(g, formatAmount(value, flowFormat), x + span / 2, mid, 'center', color, font, below, {
              left,
              right: left + bar,
              color: blend(parseColor(color) ?? below, 0.2, below),
            })
          break
        }
        case 'mine':
          drawMine(g, row, x, y, span, rowHeight, palette, font, below, amountFormat, options.trade ?? null)
          break
        case 'last':
          if (row.last)
            barredText(
              g,
              formatAmount(row.last.amount, amountFormat),
              x + span / 2,
              mid,
              'center',
              row.last.side === 'buy' ? palette.buys : palette.sells,
              `600 ${font}`,
              below,
              null,
            )
          break
        case 'changes':
          if (row.change !== null)
            barredText(
              g,
              `${row.change > 0 ? '+' : ''}${formatAmount(row.change, amountFormat)}`,
              x + span / 2,
              mid,
              'center',
              row.change > 0 ? palette.buys : palette.sells,
              font,
              below,
              null,
            )
          break
        case 'combined': {
          const cell = row.combined
          if (cell === null) break
          if (cell.change !== null)
            barredText(
              g,
              `${cell.change > 0 ? '+' : ''}${formatAmount(cell.change, amountFormat)}`,
              x + span / 4,
              mid,
              'center',
              cell.change > 0 ? palette.buys : palette.sells,
              font,
              below,
              null,
            )
          if (cell.traded !== null)
            barredText(
              g,
              formatAmount(cell.traded, amountFormat),
              x + (span * 3) / 4,
              mid,
              'center',
              palette.text,
              font,
              below,
              null,
            )
          break
        }
        case 'inside':
        case 'above':
        case 'below': {
          // 只写数字：穿卖一按主动买的颜色、穿买一按主动卖的颜色，价差内用正文色。
          const value = row[column.id]
          if (value !== null)
            barredText(
              g,
              formatAmount(value, flowFormat),
              x + span / 2,
              mid,
              'center',
              column.id === 'above' ? palette.buys : column.id === 'below' ? palette.sells : palette.text,
              font,
              below,
              null,
            )
          break
        }
        case 'price':
          // 最新成交那一档：左边一条按买卖着色的竖条（ATAS 价格列的最新成交标记，[KB-cols]）。
          if (row.last) {
            g.fillStyle = row.last.side === 'buy' ? palette.buys : palette.sells
            g.fillRect(x + 1, y + 1, LAST_MARK_WIDTH, rowHeight - 2)
          }
          {
            const priceText = row.price.toFixed(decimals)
            const priceFont = row.best ? `600 ${scaleFont(font, 1.17)}` : font
            text(g, priceText, x + span / 2, mid, 'center', row.best ? palette.text : palette.price, priceFont)
            const marks = levels.get(row.index)
            if (marks) drawLevelMarks(g, marks, x, span, mid, g.measureText(priceText).width, font, held === row.index)
          }
          // 开仓均价那一档：价格格描一圈持仓色的框，左边写「多 3」（ATAS Price 列的持仓标记）
          if (position && held === row.index) {
            const color = palette.position ?? palette.text
            g.strokeStyle = color
            g.lineWidth = 2
            g.strokeRect(x + 1, y + 1, span - 2, rowHeight - 2)
            text(g, position.label, x + LAST_MARK_WIDTH + 4, mid, 'left', color, `600 ${font}`)
          }
          break
        case 'pnl': {
          // 在这一档平仓的浮盈（量 ×（价 − 均价）× 乘数），涨跌色；没有持仓空着
          const value = position ? levelPnl(position, row.price) : null
          if (value === null) break
          const sign = value > 0 ? '+' : value < 0 ? '−' : ''
          barredText(
            g,
            `${sign}${formatAmount(Math.abs(value), amountFormat)}`,
            x + span / 2,
            mid,
            'center',
            value > 0 ? (palette.up ?? palette.buys) : value < 0 ? (palette.down ?? palette.sells) : palette.muted,
            font,
            below,
            null,
          )
          break
        }
        case 'delta': {
          if (row.delta === null) barredText(g, '-', x + span / 2, mid, 'center', palette.muted, font, below, null)
          else
            barredText(
              g,
              formatDelta(row.delta),
              x + span / 2,
              mid,
              'center',
              row.delta > 0 ? palette.buys : row.delta < 0 ? palette.sells : palette.muted,
              font,
              below,
              null,
            )
          break
        }
      }
    }
    if (row.best) {
      g.fillStyle = palette.bestLine
      g.fillRect(0, y, width, 1)
      g.fillRect(0, y + rowHeight - 1, width, 1)
    }
  })
  const center = options.center
  if (center) {
    g.fillStyle = center.color || palette.muted
    g.fillRect(0, center.row * rowHeight - Math.floor(center.width / 2), width, center.width)
  }
}

/**
 * 我们的挂单列（ATAS 的 My buy orders / My sell orders，[KB-cols]）：这一档有挂单就整格按买卖着色，写数量（止损单前面加 S），
 * 最右边一截是撤单的叉；正在拖的原位变淡，拖到的那一档画一个虚边的影子。
 */
function drawMine(
  g: Context2D,
  row: DomRow,
  x: number,
  y: number,
  span: number,
  rowHeight: number,
  palette: DomPalette,
  font: string,
  below: Rgb,
  format: AmountFormat | undefined,
  trade: NonNullable<DrawOptions['trade']> | null,
) {
  const cell = row.mine ?? null
  const body = Math.max(0, span - CANCEL_ZONE)
  if (trade?.ghost && trade.ghost.index === row.index) {
    const color = trade.ghost.buy ? palette.buys : palette.sells
    g.strokeStyle = color
    g.setLineDash([3, 2])
    g.lineWidth = 1
    g.strokeRect(x + 1.5, y + 1.5, span - 3, rowHeight - 3)
    g.setLineDash([])
    barredText(
      g,
      formatAmount(trade.ghost.qty, format),
      x + body / 2,
      y + rowHeight / 2,
      'center',
      color,
      font,
      below,
      null,
    )
  }
  if (cell === null) return
  const faded = trade !== null && cell.ids.every((id) => trade.dragging.has(id))
  g.globalAlpha = faded ? 0.35 : 1
  const both = cell.buy > 0 && cell.sell > 0
  const parts = [
    ...(cell.buy > 0 ? [{ value: cell.buy, color: palette.buys }] : []),
    ...(cell.sell > 0 ? [{ value: cell.sell, color: palette.sells }] : []),
  ]
  parts.forEach((part, index) => {
    const left = x + (both ? (index * body) / 2 : 0)
    const width = both ? body / 2 : body
    g.globalAlpha = faded ? 0.1 : 0.22
    g.fillStyle = part.color
    g.fillRect(left + 1, y + 1, width - 1, rowHeight - 2)
    g.globalAlpha = faded ? 0.35 : 1
    const label = `${cell.stop ? 'S ' : ''}${formatAmount(part.value, format)}`
    barredText(g, label, left + width / 2, y + rowHeight / 2, 'center', part.color, font, below, {
      left: left + 1,
      right: left + width,
      color: blend(parseColor(part.color) ?? below, 0.22, below),
    })
  })
  barredText(g, '×', x + span - CANCEL_ZONE / 2, y + rowHeight / 2, 'center', palette.text, font, below, null)
  g.globalAlpha = 1
}

type Bar = { left: number; right: number; color: Rgb }

/**
 * 画一段字，颜色按它压着的底色选（对比度 ≥ 4.5:1）：整段在色条上取对色条够的，完全在条外取对底色够的；
 * 色条的边正好切过这段字时，字对条和对底色都得够，调不出来（一亮一暗）就按条选色、再描一圈相反色的边。
 * 首选色 preferred 够就原样用，不够再往白或黑的方向调到刚好够（涨跌、买卖的色相尽量保留）。
 */
function barredText(
  g: Context2D,
  value: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  preferred: string,
  font: string,
  below: Rgb,
  bar: Bar | null,
) {
  g.font = font
  const width = g.measureText(value).width
  const start = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x
  const end = start + width
  const covers = bar !== null && bar.right - bar.left > 0 && bar.left < end && bar.right > start
  const whole = covers && bar.left <= start && bar.right >= end
  if (!covers || whole) {
    text(g, value, x, y, align, legibleInk(preferred, [whole ? bar.color : below]) ?? preferred, font)
    return
  }
  const both = legibleInk(preferred, [bar.color, below])
  if (both !== null) {
    text(g, value, x, y, align, both, font)
    return
  }
  const ink = legibleInk(preferred, [bar.color]) ?? preferred
  g.textAlign = align
  g.lineWidth = 3
  g.lineJoin = 'round'
  const parsed = parseColor(ink) ?? bar.color
  const [r, gr, b] = opposite(parsed)
  g.strokeStyle = `rgb(${r}, ${gr}, ${b})`
  g.strokeText(value, x, y)
  text(g, value, x, y, align, ink, font)
}

/**
 * 价位标记（#741）：在价格数字左右各画一段 1px 横线（不压在数字上），颜色取第一条；几条在同一档时标签用「 · 」连起来，
 * 写在格子右边、比正文小一号，放不下就截短加「…」，连一个字都放不下就只画线。持仓标记那一档左边写着「多 3」，左边那段不画。
 */
function drawLevelMarks(
  g: Context2D,
  marks: readonly DomLevelMark[],
  x: number,
  span: number,
  mid: number,
  priceWidth: number,
  font: string,
  held: boolean,
) {
  const color = marks[0].color
  const small = scaleFont(font, 0.85)
  const gap = 3
  const left = x + span / 2 - priceWidth / 2 - gap
  const right = x + span / 2 + priceWidth / 2 + gap
  const end = x + span - 2
  g.font = small
  let label = marks
    .map((mark) => mark.label)
    .filter((item) => item !== '')
    .join(' · ')
  const room = end - right - gap
  if (label && g.measureText(label).width > room) {
    while (label.length > 1 && g.measureText(`${label}…`).width > room) label = label.slice(0, -1)
    label = label.length > 1 ? `${label}…` : ''
  }
  const labelWidth = label ? g.measureText(label).width : 0
  const y = Math.round(mid)
  g.fillStyle = color
  if (!held) g.fillRect(x + LAST_MARK_WIDTH + 2, y, Math.max(0, left - (x + LAST_MARK_WIDTH + 2)), 1)
  g.fillRect(right, y, Math.max(0, (label ? end - labelWidth - gap : end) - right), 1)
  if (label) text(g, label, end, mid, 'right', color, small)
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
