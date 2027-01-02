// SPDX-License-Identifier: AGPL-3.0-only
import { followTheme } from '../kit/market/follow-theme'
import { snapY, textOrigin } from '../kit/paint/display'
import { layoutColumns, type LaidColumn } from '../kit/table/column-layout'
import { blend, legibleInk, opposite, parseColor, type Rgb } from '../kit/paint/legible-ink'
import type { Context2D } from '../kit/paint/paint-protocol'
import { BOOK_RAMPS } from '../kit/market/book-defaults'
import type { DomSignalRow } from './dom-signals'
import type { domGrid } from './dom-layout'
import type { ColumnState, Settings } from '../kit/types'
import { formatAmount, formatDelta, heat, type AmountFormat, type DomRow, type FlowMode } from '../kit/market/dom-model'
import { CANCEL_ZONE } from '../ledger-tables/click-orders'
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
  | 'size'
  | 'total'
  | 'bidChanges'
  | 'askChanges'
  | 'recent'
  | 'session'
  | 'signals'
  | 'orderCount'
  | 'mbo'
// 只允许原有 KATANA 交互列发出点价动作，新增的观察列不会自动成为交易入口。
export const DOM_ACTION_COLUMNS: readonly DomColumnId[] = [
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
export const DOM_COLUMN_IDS: readonly DomColumnId[] = [
  ...DOM_ACTION_COLUMNS,
  'size',
  'total',
  'bidChanges',
  'askChanges',
  'recent',
  'session',
  'signals',
  'orderCount',
  'mbo',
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
  bidFill?: string
  askFill?: string
  fillAlpha?: number
  divider?: string
  border?: string
  middle?: string
  buys: string
  sells: string
  bidRamp: string[]
  askRamp: string[]
  /** 热力条的不透明度。 */
  barAlpha: number
  /** 持仓标记的颜色、盈亏列的涨跌色（#1732 F8）；不给用正文色与买卖色。 */
  position?: string
  up?: string
  down?: string
}

const css = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim()

/** 从元素上读主题对应的颜色。KATANA 主题用 tokens 里给 DOM 定的买卖色阶；Ocean 照 OpenMarket 截图的紫 → 黄。 */
export function readPalette(element: Element, theme: string, s: Settings = {}): DomPalette {
  const palette = themePalette(element, theme === 'katana' ? 'katana' : 'ocean')
  const ramp = theme === 'ocean' ? undefined : BOOK_RAMPS[theme === 'marine' ? 'ocean' : theme]
  // 用户自选柱色优先。留空恢复主题五级热力。
  if (ramp) palette.bidRamp = palette.askRamp = ramp
  const colors = followTheme(s)
  if (colors.bidBarColor) palette.bidRamp = [String(colors.bidBarColor)]
  if (colors.askBarColor) palette.askRamp = [String(colors.askBarColor)]
  if (Number(s.barOpacity) >= 0) palette.barAlpha = Number(s.barOpacity) / 100
  if (s.textColor) palette.text = palette.price = String(s.textColor)
  if (s.headerColor) palette.muted = String(s.headerColor)
  if (s.backgroundColor) palette.background = String(s.backgroundColor)
  if (colors.buyAccent) palette.buys = String(colors.buyAccent)
  if (colors.sellAccent) palette.sells = String(colors.sellAccent)
  if (s.bidFill) palette.bidFill = String(s.bidFill)
  if (s.askFill) palette.askFill = String(s.askFill)
  if (s.middleColor) palette.middle = String(s.middleColor)
  if (s.dividerColor) palette.divider = String(s.dividerColor)
  if (s.borderColor) palette.border = String(s.borderColor)
  palette.fillAlpha = Number(s.fillOpacity ?? 0) / 100
  return palette
}

function themePalette(element: Element, theme: DomTheme): DomPalette {
  const style = getComputedStyle(element)
  const base = {
    text: css(style, '--ink-100'),
    price: css(style, '--ink-200'),
    muted: css(style, '--ink-300'),
    background: css(style, '--kc-surface'),
    bestLine: css(style, '--ink-200'),
    // 持仓用图上持仓线同一个色（--signal-blue），盈亏用涨跌色（不是买卖色）
    position: css(style, '--signal-blue'),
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
      // 浅色主题（Paper，#2734）：viridis 最热那端是 #fde725 的亮黄，八成不透明铺在近白的底上刺眼；压到 40%，
      // 色阶的先后不变（还是紫 → 绿 → 黄），亮黄成了奶黄。40% 是对着 Paper 的内容底 #fbfaf6 调的：55% 时最热格是 #fcf083，
      // 截图里仍是最扎眼的一块；40% 时是 #fcf2a2，格里的深色数字（ink-100）对比度 > 15:1。深色主题照旧 0.8。
      barAlpha: style.colorScheme === 'light' ? 0.4 : 0.8,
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

type QueueOrder = { id: string; side: 'buy' | 'sell'; remaining: number; price: number }
export type DrawOptions = {
  queues?: ReadonlyMap<number, readonly QueueOrder[]>
  pointer?: { x: number; y: number } | null
  onLot?: (order: QueueOrder, priority: number) => void
  quoteOrders?: boolean
  grid?: ReturnType<typeof domGrid>
  signalRows?: ReadonlyMap<number, DomSignalRow>
  pairTrades?: boolean
  runningDelta?: boolean
  edgeAmounts?: boolean
  pressureShare?: number | null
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
  /** 同组别的面板悬停在此价位对应的档位（序号）：整行淡亮并勾上下细线，不触发本地下单态。 */
  linkedHoverRow?: number | null
  /** 点价下单（#1700）：指针停在哪一档（整行淡淡提亮）、正在拖的委托（原位变淡）与拖到的那一档（画一个虚边的影子）。 */
  trade?: {
    interactive?: boolean
    hover: number | null
    dragging: ReadonlySet<string>
    ghost: { index: number; qty: number; buy: boolean } | null
  } | null
  /** 盘口这个品种上的持仓（#1732 F8）：价格列标开仓均价那一档，「盈亏」列写每一档平仓的浮盈；没有是 null。 */
  position?: (DomPosition & { tick: number; step: number }) | null
}

/** 中心线（ATAS 的 Center Line：Show / Width / Color）；颜色空串用主题的次要文字色。 */
export type CenterLine = { width: number; color: string }

/** 画一屏。坐标是 CSS 像素，调用方先按设备像素比缩放好。 */
export function drawDom(
  g: Context2D,
  rows: readonly DomRow[],
  columns: readonly DomColumn[],
  options: DrawOptions,
): void {
  const { width, height, rowHeight: normalHeight, palette, sensitivity, decimals, font } = options
  const display = options.flowDisplay ?? 'both'
  const amountFormat = options.format
  // 笔数是整数，不写小数。
  const flowFormat =
    options.flow === 'count' && (amountFormat?.digits ?? -1) < 0
      ? { abbreviate: amountFormat?.abbreviate ?? true, digits: 0 }
      : amountFormat
  // 画布不透明（dom-painter）：clearRect 只会清成黑，再铺一层面板底色。
  g.clearRect(0, 0, width, height)
  g.fillStyle = palette.background
  g.fillRect(0, 0, width, height)
  // 量条的长度按 bid / ask（累计模式下是累计值）；热度色按单档量，累计模式里也是。
  let depth = 0
  let levelMax = 0
  let flow = 0
  let volume = 0
  let session = 0
  let cvd = 0
  let pulling = 0
  for (const sig of options.signalRows?.values() ?? []) {
    session = Math.max(session, sig.session ?? 0, sig.priorSession ?? 0)
    cvd = Math.max(cvd, Math.abs(sig.cvd ?? 0))
    pulling = Math.max(pulling, Math.abs(sig.bidChanges ?? 0), Math.abs(sig.askChanges ?? 0))
  }
  for (const row of rows) {
    depth = Math.max(depth, row.bid ?? 0, row.ask ?? 0)
    levelMax = Math.max(levelMax, row.bidLevel ?? 0, row.askLevel ?? 0)
    flow = Math.max(flow, row.buys ?? 0, row.sells ?? 0)
    volume = Math.max(volume, row.volume ?? 0)
  }
  g.textBaseline = 'middle'
  const base: Rgb = parseColor(palette.background) ?? [0, 0, 0]
  // OpenMarket 订单梯（2026-12-22）：数量、普通价、最佳价分别为 13、14、20 像素。
  // 保留字号自定义，只有加高的最佳价行可用大字。
  const priceFont = options.edgeAmounts ? '500 ' + scaleFont(font, 14 / 13) : font
  const centerFont = options.edgeAmounts ? '700 ' + scaleFont(font, 20 / 13) : '600 ' + scaleFont(font, 1.17)
  const position = options.position ?? null
  const held = position ? positionIndex(position, position.tick, position.step) : null
  rows.forEach((row, index) => {
    const y = options.grid?.topOf(index) ?? index * normalHeight
    const rowHeight = options.grid ? options.grid.topOf(index + 1) - y : normalHeight
    const signal = options.signalRows?.get(row.index)
    const mid = y + rowHeight / 2
    let background = base
    if (row.best && (options.pressureShare != null || palette.middle)) {
      g.globalAlpha = palette.middle ? 1 : palette.barAlpha
      g.fillStyle = palette.middle ?? palette.muted
      background = blend(parseColor(palette.middle ?? palette.muted) ?? base, g.globalAlpha, base)
      g.fillRect(0, y, width, rowHeight)
      g.globalAlpha = 1
    }
    if (palette.divider) {
      g.fillStyle = palette.divider
      g.fillRect(0, y + rowHeight - 1, width, 1)
    }
    if ((options.trade && options.trade.hover === row.index) || options.hoverRow === row.index) {
      g.globalAlpha = 0.1
      g.fillStyle = palette.text
      g.fillRect(0, y, width, rowHeight)
      g.globalAlpha = 1
    } else if (options.linkedHoverRow === row.index) {
      g.fillStyle = palette.text
      g.globalAlpha = 0.12
      g.fillRect(0, y, width, rowHeight)
      g.globalAlpha = 0.45
      g.fillRect(0, y, width, 1)
      g.fillRect(0, y + rowHeight - 1, width, 1)
      g.globalAlpha = 1
    }
    for (const column of columns) {
      const { x, width: span } = column
      const textAt = x + span * 0.6
      // 只对超出可用宽度的读数收窄字形，不能让极端量值盖到相邻列。
      const cap = Math.max(1, (column.id === 'combined' ? span / 2 : span) - 8)
      const isBid = column.id === 'bids' || (column.id === 'size' && row.bid !== null)
      const isAsk = column.id === 'asks' || (column.id === 'size' && row.ask !== null)
      const fill = isBid ? palette.bidFill : isAsk ? palette.askFill : undefined
      let below = background
      if (fill && palette.fillAlpha) {
        g.globalAlpha = palette.fillAlpha
        g.fillStyle = fill
        g.fillRect(x, y, span, rowHeight)
        g.globalAlpha = 1
        below = blend(parseColor(fill) ?? background, palette.fillAlpha, background)
      }
      if (palette.border && x > 0) {
        g.fillStyle = palette.border
        g.fillRect(x, y, 1, rowHeight)
      }
      switch (column.id) {
        case 'size':
        case 'bids':
        case 'asks': {
          const value = isBid ? row.bid : row.ask
          if (value === null) break
          const bar = depth > 0 ? (value / depth) * span : 0
          const ramp = isBid ? palette.bidRamp : palette.askRamp
          const heated = heat(isBid ? (row.bidLevel ?? 0) : (row.askLevel ?? 0), levelMax, sensitivity)
          // 自选纯色时热度控制透明度，让同色的大单与小单仍有区别。
          const opacity = ramp.length === 1 ? palette.barAlpha * Math.sqrt(heated) : palette.barAlpha
          g.fillStyle = rampColor(ramp, heated, opacity)
          const left = isBid ? x + span - bar : x
          g.fillRect(left, y + 1, bar, rowHeight - 2)
          // 色条叠在画布后面的底色上：字压着的是叠好之后的颜色（below）。
          // #2983，OpenMarket DOM 2026-12-22 实测买单靠左、卖单靠右，离外侧边缘约 8px。
          const edge = Math.min(8, span / 2)
          const at = options.edgeAmounts ? (isBid ? x + edge : x + span - edge) : textAt
          barredText(
            g,
            formatAmount(value, amountFormat),
            at,
            mid,
            options.edgeAmounts && isBid ? 'left' : 'right',
            signal?.big ? (isBid ? palette.buys : palette.sells) : palette.text,
            signal?.big ? `700 ${font}` : font,
            below,
            {
              left,
              right: left + bar,
              color: blend(rampRgb(ramp, heated), opacity, below),
            },
            Math.max(1, span - edge * 2),
            x + edge,
          )
          break
        }
        case 'orderCount':
        case 'mbo': {
          const queue = options.queues?.get(row.index)
          if (!queue?.length) break
          if (column.id === 'orderCount') {
            text(g, String(queue.length), x + span / 2, mid, 'center', palette.text, font, cap)
            break
          }
          let right = x + span - 3
          g.font = font
          let priority = 0
          for (const order of queue) {
            priority++
            const amount = order.remaining * (options.quoteOrders ? order.price : 1)
            const label = amount < 0.01 ? String(Number(amount.toPrecision(2))) : formatAmount(amount, amountFormat)
            const w = g.measureText(label).width + 8
            if (right - w < x + 2) break
            g.fillStyle = order.side === 'buy' ? palette.buys : palette.sells
            const pointer = options.pointer
            const hot =
              pointer && pointer.x >= right - w && pointer.x < right && pointer.y >= y && pointer.y < y + rowHeight
            if (hot) options.onLot?.(order, priority)
            const opacity = g.globalAlpha
            g.globalAlpha = hot || order.id.startsWith('P:') ? 0.58 : 0.19
            g.fillRect(right - w, y + 2, w - 2, rowHeight - 4)
            g.globalAlpha = opacity
            g.fillRect(right - w, y + rowHeight - 3, w - 2, 2)
            text(g, label, right - w / 2, mid, 'center', palette.text, font)
            right -= w
          }
          break
        }
        case 'total':
          if (row.total != null)
            barredText(
              g,
              formatAmount(row.total, amountFormat),
              x + span / 2,
              mid,
              'center',
              palette.muted,
              font,
              below,
              null,
              cap,
            )
          break
        case 'signals':
          if (signal?.label) text(g, signal.label, x + span / 2, mid, 'center', palette.text, font, cap)
          break
        case 'recent':
          if (signal?.recent != null) {
            g.globalAlpha = signal.recentAlpha ?? 1
            const color = signal.recentSplit
              ? signal.recentSide === 'buy'
                ? palette.buys
                : palette.sells
              : palette.text
            text(g, formatAmount(signal.recent, amountFormat), x + span / 2, mid, 'center', color, font, cap)
            g.globalAlpha = 1
          }
          break
        case 'session':
        case 'askChanges':
        case 'bidChanges': {
          const profile = column.id === 'session'
          const value = signal?.[column.id]
          if (profile && signal?.priorSession && session) {
            g.globalAlpha = 0.1
            g.fillStyle = palette.muted
            g.fillRect(x, y + 1, (span * signal.priorSession) / session, rowHeight - 2)
            g.globalAlpha = 1
          }
          if (value == null) break
          const sign = !profile && value > 0 ? '+' : ''
          const maximum = profile ? session : pulling
          const bar = maximum > 0 ? (span * Math.abs(value)) / maximum : 0
          const color = profile ? palette.text : value > 0 ? palette.buys : palette.sells
          if (bar > 0) {
            g.globalAlpha = 0.2
            g.fillStyle = color
            g.fillRect(value < 0 ? x + span - bar : x, y + 1, bar, rowHeight - 2)
            g.globalAlpha = 1
          }
          text(
            g,
            sign + formatAmount(value, amountFormat),
            x + span / 2,
            mid,
            'center',
            color,
            signal?.poc && profile ? `700 ${font}` : font,
            cap,
          )
          if (profile && (signal?.valueArea || signal?.poc)) {
            g.fillStyle = signal?.poc ? palette.buys : palette.muted
            g.fillRect(x, y + rowHeight - 1, span, 1)
          }
          if (profile && signal?.single) {
            g.fillStyle = palette.text
            g.fillRect(x, y + 1, LAST_MARK_WIDTH, rowHeight - 2)
          }
          break
        }
        case 'buys':
        case 'sells':
        case 'volume': {
          if (options.pairTrades && column.id === 'buys') {
            const half = span / 2
            for (const side of ['buys', 'sells'] as const) {
              const value = row[side]
              if (value === null) continue
              const color = palette[side]
              const bar = display !== 'number' && flow > 0 ? (half * value) / flow : 0
              const left = side === 'buys' ? x + half - bar : x + half
              if (bar > 0) {
                g.fillStyle = color
                g.globalAlpha = 0.2
                g.fillRect(left, y + 1, bar, rowHeight - 2)
                g.globalAlpha = 1
              }
              if (display !== 'bar')
                barredText(
                  g,
                  formatAmount(value, flowFormat),
                  x + half + (side === 'buys' ? -3 : 3),
                  mid,
                  side === 'buys' ? 'right' : 'left',
                  color,
                  font,
                  below,
                  null,
                  Math.max(1, half - 6),
                )
            }
            break
          }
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
            barredText(
              g,
              formatAmount(value, flowFormat),
              x + span / 2,
              mid,
              'center',
              color,
              font,
              below,
              {
                left,
                right: left + bar,
                color: blend(parseColor(color) ?? below, 0.2, below),
              },
              cap,
            )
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
              cap,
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
              cap,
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
              cap,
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
              cap,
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
              cap,
            )
          break
        }
        case 'price':
          // 最新成交那一档：左边一条按买卖着色的竖条（ATAS 价格列的最新成交标记，[KB-cols]）。
          if (row.last) {
            g.fillStyle = row.last.side === 'buy' ? palette.buys : palette.sells
            g.fillRect(x + 1, y + 1, LAST_MARK_WIDTH, rowHeight - 2)
          }
          text(
            g,
            row.price.toFixed(decimals),
            x + span / 2,
            mid,
            'center',
            row.best ? palette.text : palette.price,
            row.best ? (options.edgeAmounts && rowHeight <= normalHeight ? priceFont : centerFont) : priceFont,
            cap,
          )
          // 开仓均价那一档：价格格描一圈持仓色的框，左边写「多 3」（ATAS Price 列的持仓标记）
          if (position && held === row.index) {
            const color = palette.position ?? palette.text
            g.strokeStyle = color
            g.lineWidth = 2
            g.strokeRect(x + 1, y + 1, span - 2, rowHeight - 2)
            // 窄格保留持仓框和完整价格，数量仍在盘口顶部显示。
            const priceWidth = Math.min(cap, g.measureText(row.price.toFixed(decimals)).width)
            const available = (span - priceWidth) / 2 - LAST_MARK_WIDTH - 8
            g.font = `600 ${font}`
            if (g.measureText(position.label).width <= available) {
              text(g, position.label, x + LAST_MARK_WIDTH + 4, mid, 'left', color, g.font)
            }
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
            cap,
          )
          break
        }
        case 'delta': {
          if (options.runningDelta) {
            if (signal?.cvd == null) break
            const v = signal.cvd
            const color = v > 0 ? palette.buys : v < 0 ? palette.sells : palette.muted
            const length = cvd > 0 ? (span * Math.abs(v)) / cvd : 0
            g.globalAlpha = 0.2
            g.fillStyle = color
            g.fillRect(v < 0 ? x + span - length : x, y + 1, length, rowHeight - 2)
            g.globalAlpha = 1
            text(g, (v > 0 ? '+' : '') + formatAmount(v, amountFormat), x + span / 2, mid, 'center', color, font, cap)
            break
          }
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
              cap,
            )
          break
        }
      }
    }
    if (row.best && options.pressureShare != null) {
      // #2983，OpenMarket 买一行底部双色条约 3px。沿用当前窗口的单档挂单压力。
      const split = width * options.pressureShare
      const h = Math.min(3, rowHeight)
      g.fillStyle = palette.bidRamp.at(-1) ?? palette.buys
      g.fillRect(0, y + rowHeight - h, split, h)
      g.fillStyle = palette.askRamp.at(-1) ?? palette.sells
      g.fillRect(split, y + rowHeight - h, width - split, h)
    } else if (row.best) {
      g.fillStyle = palette.bestLine
      g.fillRect(0, y, width, 1)
      g.fillRect(0, y + rowHeight - 1, width, 1)
    }
  })
  const center = options.center
  if (center) {
    g.fillStyle = center.color || palette.muted
    g.fillRect(
      0,
      (options.grid?.topOf(center.row) ?? center.row * normalHeight) - Math.floor(center.width / 2),
      width,
      center.width,
    )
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
  const quantity = (value: number) => {
    const label = formatAmount(value, format)
    return value > 0 && Number(label) === 0 ? String(Number(value.toPrecision(5))) : label
  }
  const cell = row.mine ?? null
  const interactive = trade?.interactive !== false
  const body = Math.max(0, span - (interactive ? CANCEL_ZONE : 0))
  if (trade?.ghost && trade.ghost.index === row.index) {
    const color = trade.ghost.buy ? palette.buys : palette.sells
    g.strokeStyle = color
    g.setLineDash([3, 2])
    g.lineWidth = 1
    g.strokeRect(x + 1.5, y + 1.5, span - 3, rowHeight - 3)
    g.setLineDash([])
    barredText(g, quantity(trade.ghost.qty), x + body / 2, y + rowHeight / 2, 'center', color, font, below, null)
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
    const label = `${cell.stop ? 'S ' : ''}${quantity(part.value)}`
    barredText(
      g,
      label,
      left + width / 2,
      y + rowHeight / 2,
      'center',
      part.color,
      font,
      below,
      {
        left: left + 1,
        right: left + width,
        color: blend(parseColor(part.color) ?? below, 0.22, below),
      },
      Math.max(1, width - 6),
    )
  })
  if (interactive)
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
  maxWidth?: number,
  minLeft?: number,
) {
  g.font = font
  // 不同浏览器为适应 maxWidth 可能压窄字形或改变字号，按未压缩的覆盖范围检查两侧底色。
  const width = g.measureText(value).width
  // 右对齐的长数字过了列左界时，向右借同一格的空位。
  if (minLeft !== undefined && align === 'right') x = Math.max(x, minLeft + Math.min(width, maxWidth ?? width))
  const start = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x
  const end = start + width
  const covers = bar !== null && bar.right - bar.left > 0 && bar.left < end && bar.right > start
  const whole = covers && bar.left <= start && bar.right >= end
  if (!covers || whole) {
    text(g, value, x, y, align, legibleInk(preferred, [whole ? bar.color : below]) ?? preferred, font, maxWidth)
    return
  }
  const both = legibleInk(preferred, [bar.color, below])
  if (both !== null) {
    text(g, value, x, y, align, both, font, maxWidth)
    return
  }
  const ink = legibleInk(preferred, [bar.color]) ?? preferred
  g.textAlign = align
  g.lineWidth = 3
  g.lineJoin = 'round'
  const parsed = parseColor(ink) ?? bar.color
  const [r, gr, b] = opposite(parsed)
  g.strokeStyle = `rgb(${r}, ${gr}, ${b})`
  if (maxWidth === undefined) g.strokeText(value, x, y)
  else g.strokeText(value, x, y, maxWidth)
  text(g, value, x, y, align, ink, font, maxWidth)
}

function text(
  g: Context2D,
  value: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  color: string,
  font: string,
  maxWidth?: number,
) {
  g.font = font
  g.fillStyle = color
  const ratio = (g as { ratio?: number }).ratio
  const origin = textOrigin(g, value, x, align, ratio, maxWidth)
  g.textAlign = origin.align
  if (maxWidth === undefined) g.fillText(value, origin.x, snapY(y, ratio))
  else g.fillText(value, origin.x, snapY(y, ratio), maxWidth)
}

/** "12px Inter" → 字号乘以 factor。 */
function scaleFont(font: string, factor: number): string {
  return font.replace(/(\d+(?:\.\d+)?)px/, (_, size: string) => `${Math.round(Number(size) * factor)}px`)
}
