// SPDX-License-Identifier: AGPL-3.0-only
// 价格线（照 lightweight-charts 的 createPriceLine）：委托、持仓、告警这类横线。基于可画层：线画在中层，标签进价格轴跟其他标签一起让位；
// 给了 id 的线在上下 4px 内能命中（悬停变手形，单击事件的 hovered 是这个 id）。开了 draggable 的线能上下拖着改价
// （照 TradingView 的委托线、告警线：拖的时候线和价格标签跟着走，价格按图的精度取整；松手才算数，Esc 放回原处），
// 拖动的每一步经 subscribeDrag 告诉宿主，宿主在 end 时把新价存下来。
// 开了 tag 的线在线上多画一块标签条（照 TradingView 的委托线、持仓线：[名字 | 数量或盈亏 | ✕]）；closable 的标签条末尾有个 ✕，
// 命中它的 id 是「线 id:close」，单击事件的 hovered 带着它，宿主据此撤单、平仓。draggable 给 'out' 时线自己不动：从线上按住往外拖
// （照 TradingView 把止盈止损从持仓线上拖出来），拖到哪一价由 subscribeDrag 的每一步报给宿主，宿主在 end 时决定做什么。

import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'
import { readableOn, scaleFont, strokeRow } from '../render/canvas'
import type { LineStyle } from '../model/types'

/**
 * title：写在价格前面的名字；pane：画在哪一格（默认主图）；draggable：能拖着改价（要给 id），'out' 是线不动、只报拖到的价；
 * tag：画标签条（title、body、✕）；body：标签条里的第二段字（数量、浮动盈亏），空就不画这一段；bodyColor 是它的字色（null 用图的文字色）；
 * closable：标签条末尾带 ✕。tagAlign：标签条靠哪边（'left' 离窗格左边 44px，'right' 靠着右侧价格轴、离窗格右边 36px，给宿主在价格轴边上的「+」按钮留出位置（按钮约占右边 4 到 22px，再空 14px），持仓线用，照 TradingView）；
 * chips：标签条左边的小块（⇅ 反手钮、虚线的 TP / SL 占位）：interactive 的能点（命中 id 是「线 id:块 key」），不 interactive 的只占位、
 * 不能点也不能拖。
 */
export type PriceLineChip = {
  key: string
  /** 块里的字（TP、SL）；icon 给了画图标。 */
  text?: string
  icon?: 'reverse'
  color: string
  /** 边框画成虚线（占位的块）。 */
  dashed?: boolean
  interactive?: boolean
}
export type PriceLineOptions = {
  price: number
  color: string
  lineWidth: number
  lineStyle: LineStyle
  lineVisible: boolean
  axisLabelVisible: boolean
  title: string
  pane: string
  id: string | null
  draggable: boolean | 'out'
  tag: boolean
  body: string
  bodyColor: string | null
  closable: boolean
  tagAlign: 'left' | 'right'
  /** 标签条离它贴着的那一边（右对齐是价格轴、左对齐是窗格左边）再挪开多少 CSS 像素（照 ATAS Position › Offset）。 */
  tagOffset: number
  /** 标签条第二段（盈亏、数量那一段）的底色；null 用图的背景色。 */
  tagBackground: string | null
  /** 点标签条的名字块或第二段报 `${id}:tag`（宿主用它切换盈亏单位）；按住拖动照旧是拖这条线。 */
  tagClickable: boolean
  chips: readonly PriceLineChip[]
}
export type PriceLineInput = Partial<PriceLineOptions> & Pick<PriceLineOptions, 'price' | 'color'>
/** 拖动的一步：start 按住挪动的第一下，move 每一步，end 松手（price 是新价），cancel 放回原处（price 是原来的价）。 */
export type PriceLineDragEvent = { phase: 'start' | 'move' | 'end' | 'cancel'; price: number }
export type PriceLine = {
  applyOptions(patch: Partial<PriceLineOptions>): void
  options(): PriceLineOptions
  /** 拖动这条线的每一步；返回退订函数。 */
  subscribeDrag(listener: (event: PriceLineDragEvent) => void): () => void
  remove(): void
}

const DEFAULTS = {
  lineWidth: 1,
  lineStyle: 'dashed',
  lineVisible: true,
  axisLabelVisible: true,
  title: '',
  pane: 'main',
  id: null,
  draggable: false,
  tag: false,
  body: '',
  bodyColor: null,
  closable: false,
  tagAlign: 'left',
  tagOffset: 0,
  tagBackground: null,
  tagClickable: false,
  chips: [],
} as const
const HIT_PX = 4
/** 标签条（CSS 像素）：离窗格左边、高、两段文字左右留白、✕ 那一格的宽。 */
const TAG = {
  left: 44,
  height: 18,
  pad: 6,
  close: 18,
  radius: 4,
  font: 11,
  weight: 600,
  rightGap: 36,
  chipGap: 4,
  icon: 22,
}
/** 标签条的命中范围（窗格内 CSS 像素）；closeFrom 是 ✕ 那一格的左边，没有 ✕ 是 null；chips 是左边小块的范围（含不能点的，命中时要挡住线）。 */
type TagBox = {
  left: number
  right: number
  top: number
  bottom: number
  closeFrom: number | null
  chips: { key: string; left: number; right: number; interactive: boolean }[]
}

/** ⇅：左边向上、右边向下两支箭头。 */
function drawReverseIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, dpr: number, color: string) {
  const half = 4.5 * dpr
  const head = 2.5 * dpr
  const gap = 3 * dpr
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1, dpr)
  ctx.beginPath()
  ctx.moveTo(cx - gap, cy + half)
  ctx.lineTo(cx - gap, cy - half)
  ctx.moveTo(cx - gap - head, cy - half + head)
  ctx.lineTo(cx - gap, cy - half)
  ctx.lineTo(cx - gap + head, cy - half + head)
  ctx.moveTo(cx + gap, cy - half)
  ctx.lineTo(cx + gap, cy + half)
  ctx.moveTo(cx + gap - head, cy + half - head)
  ctx.lineTo(cx + gap, cy + half)
  ctx.lineTo(cx + gap + head, cy + half - head)
  ctx.stroke()
}

/** 标签条不靠窗格边、放在指定的横向位置：x（窗格内 CSS 像素）是它的左边（side 'right'，条往右伸）或右边（'left'，条往左伸）；给了 flipTo 且条在右边放不下，就改成右边贴 flipTo。 */
type TagPlace = { x: number; side: 'left' | 'right'; flipTo?: number }

/**
 * 在 y（窗格内 CSS 像素，条的垂直中线）处画一块和价格线一样的标签条（名字块用 color 做底，第二段字用 bodyColor），
 * 横向放在 place；返回它占的矩形（窗格内 CSS 像素），画不出（在窗格外）是 null。给不挂在价格线上的标注用（如聚焦的一笔交易的盈亏条）。
 */
export function drawLabelBar(
  scope: PrimitiveScope,
  bar: { title: string; body: string; color: string; bodyColor: string | null },
  y: number,
  place: TagPlace,
): { left: number; right: number; top: number; bottom: number } | null {
  return drawTag(scope, { ...DEFAULTS, price: 0, tag: true, chips: [], ...bar }, y, place)
}

/** 标签条的版面（设备像素）：只量不画，成交箭头的文字要躲开标签条时也用它。 */
function layoutTag(scope: PrimitiveScope, options: PriceLineOptions, y: number, place?: TagPlace) {
  const { ctx, dpr } = scope
  if (y < -TAG.height || y > scope.height + TAG.height) return null
  ctx.font = scaleFont(`${TAG.weight} ${TAG.font}px ${scope.options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')}`, dpr)
  const pad = TAG.pad * dpr
  const titleWidth = options.title ? ctx.measureText(options.title).width + 2 * pad : 0
  const bodyWidth = options.body ? ctx.measureText(options.body).width + 2 * pad : 0
  const closeWidth = options.closable ? TAG.close * dpr : 0
  const width = titleWidth + bodyWidth + closeWidth
  if (width === 0) return null
  const chipGap = TAG.chipGap * dpr
  const chipWidths = options.chips.map((chip) =>
    chip.icon ? TAG.icon * dpr : ctx.measureText(chip.text ?? '').width + 2 * pad,
  )
  const chipsWidth = chipWidths.reduce((total, w) => total + w + chipGap, 0)
  const placed = (): number => {
    if (!place) return 0
    const start = place.side === 'right' ? place.x * dpr : place.x * dpr - chipsWidth - width
    // 右边放不下（超出窗格）时翻到 flipTo 的左侧
    return place.flipTo !== undefined && start + chipsWidth + width > scope.width * dpr
      ? place.flipTo * dpr - chipsWidth - width
      : start
  }
  const origin = place
    ? Math.round(placed())
    : options.tagAlign === 'right'
      ? Math.round(scope.width * dpr - (TAG.rightGap + options.tagOffset) * dpr - chipsWidth - width)
      : Math.round((TAG.left + options.tagOffset) * dpr)
  const height = TAG.height * dpr
  const top = Math.round(y * dpr - height / 2)
  return {
    origin,
    left: origin + chipsWidth,
    top,
    height,
    width,
    titleWidth,
    bodyWidth,
    closeWidth,
    chipWidths,
    chipGap,
  }
}

/** 标签条：名字（线的颜色做底）、第二段字、✕；圆角边框是线的颜色。返回命中范围。 */
function drawTag(scope: PrimitiveScope, options: PriceLineOptions, y: number, place?: TagPlace): TagBox | null {
  const { ctx, dpr } = scope
  const layout = layoutTag(scope, options, y, place)
  if (!layout) return null
  const colors = scope.options.colors
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const pad = TAG.pad * dpr
  const { origin, left, top, height, width, titleWidth, bodyWidth, closeWidth, chipWidths, chipGap } = layout
  const title = options.title
  const body = options.body
  const radius = TAG.radius * dpr
  const chipBoxes: TagBox['chips'] = []
  let chipX = origin
  options.chips.forEach((chip, index) => {
    const w = chipWidths[index]
    ctx.fillStyle = colors.background
    ctx.beginPath()
    ctx.roundRect(chipX, top, w, height, radius)
    ctx.fill()
    ctx.strokeStyle = chip.color
    ctx.lineWidth = Math.max(1, dpr)
    ctx.setLineDash(chip.dashed ? [2 * dpr, 2 * dpr] : [])
    ctx.beginPath()
    ctx.roundRect(chipX + 0.5, top + 0.5, w - 1, height - 1, radius)
    ctx.stroke()
    ctx.setLineDash([])
    if (chip.icon === 'reverse') drawReverseIcon(ctx, chipX + w / 2, top + height / 2, dpr, chip.color)
    else {
      ctx.fillStyle = chip.color
      ctx.textAlign = 'center'
      ctx.fillText(chip.text ?? '', chipX + w / 2, top + height / 2 + dpr * 0.5)
      ctx.textAlign = 'left'
    }
    chipBoxes.push({
      key: chip.key,
      left: chipX / dpr,
      right: (chipX + w) / dpr,
      interactive: chip.interactive === true,
    })
    chipX += w + chipGap
  })
  ctx.fillStyle = options.tagBackground ?? colors.background
  ctx.beginPath()
  ctx.roundRect(left, top, width, height, radius)
  ctx.fill()
  let cursor = left
  if (titleWidth > 0) {
    ctx.fillStyle = options.color
    ctx.beginPath()
    ctx.roundRect(cursor, top, titleWidth, height, [
      radius,
      bodyWidth + closeWidth > 0 ? 0 : radius,
      bodyWidth + closeWidth > 0 ? 0 : radius,
      radius,
    ])
    ctx.fill()
    ctx.fillStyle = readableOn(options.color)
    ctx.fillText(title, cursor + pad, top + height / 2 + dpr * 0.5)
    cursor += titleWidth
  }
  if (bodyWidth > 0) {
    ctx.fillStyle = options.bodyColor ?? colors.text
    ctx.fillText(body, cursor + pad, top + height / 2 + dpr * 0.5)
    cursor += bodyWidth
  }
  const closeFrom = cursor
  if (closeWidth > 0) {
    const centerX = cursor + closeWidth / 2
    const centerY = top + height / 2
    const arm = 3 * dpr
    ctx.strokeStyle = colors.text
    ctx.lineWidth = Math.max(1, dpr)
    ctx.beginPath()
    ctx.moveTo(centerX - arm, centerY - arm)
    ctx.lineTo(centerX + arm, centerY + arm)
    ctx.moveTo(centerX + arm, centerY - arm)
    ctx.lineTo(centerX - arm, centerY + arm)
    ctx.stroke()
  }
  ctx.strokeStyle = options.color
  ctx.lineWidth = Math.max(1, dpr)
  ctx.beginPath()
  ctx.roundRect(left + 0.5, top + 0.5, width - 1, height - 1, radius)
  ctx.stroke()
  return {
    left: origin / dpr,
    right: (left + width) / dpr,
    top: top / dpr,
    bottom: (top + height) / dpr,
    closeFrom: closeWidth > 0 ? closeFrom / dpr : null,
    chips: chipBoxes,
  }
}

export function priceLine(input: PriceLineInput) {
  let options: PriceLineOptions = { ...DEFAULTS, ...input }
  let host: PrimitiveHost | null = null
  /** 上次画到的 y（窗格内 CSS 像素），命中测试用；y → 价格与价格精度，拖动用。 */
  let drawnAt: number | null = null
  let priceAt: ((y: number) => number) | null = null
  let precision = 2
  const listeners = new Set<(event: PriceLineDragEvent) => void>()
  const emit = (event: PriceLineDragEvent) => {
    for (const listener of listeners) listener(event)
  }
  /** 标签条上次画到的位置，命中测试用；没画是 null。 */
  let tagBox: TagBox | null = null
  /** 拖动开始时的价，取消时放回去。 */
  let origin: number | null = null
  /** 'out' 模式下拖到的价（线自己不动，松手时报这个）。 */
  let reached: number | null = null
  const drag = {
    move(_x: number, y: number) {
      if (!priceAt) return
      if (origin === null) {
        origin = options.price
        emit({ phase: 'start', price: options.price })
      }
      const price = Number(priceAt(y).toFixed(precision))
      if (options.draggable === 'out') {
        if (!(price > 0) || price === reached) return
        reached = price
        emit({ phase: 'move', price })
        return
      }
      if (!(price > 0) || price === options.price) return
      options = { ...options, price }
      host?.requestUpdate()
      emit({ phase: 'move', price })
    },
    end() {
      if (origin === null) return
      const price = options.draggable === 'out' ? (reached ?? origin) : options.price
      origin = null
      reached = null
      emit({ phase: 'end', price })
    },
    cancel() {
      if (origin === null) return
      options = { ...options, price: origin }
      const price = origin
      origin = null
      reached = null
      host?.requestUpdate()
      emit({ phase: 'cancel', price })
    },
  }
  const primitive: ChartPrimitive = {
    get pane() {
      return options.pane
    },
    draw(scope) {
      drawnAt = scope.y(options.price)
      priceAt = scope.priceAt
      precision = scope.precision
      if (options.lineVisible)
        strokeRow(scope.ctx, scope.dpr, scope.width, drawnAt, options.color, options.lineWidth, options.lineStyle)
      tagBox = options.tag && options.lineVisible ? drawTag(scope, options, drawnAt) : null
    },
    axisLabels: (scope) =>
      options.axisLabelVisible
        ? [
            {
              price: options.price,
              text: scope.format(options.price),
              // 标签条贴右时名字已经在标签条里，轴上只写价（轴标签的名字会向左伸出来盖住 ✕）
              title: options.tagAlign === 'right' && options.tag ? undefined : options.title || undefined,
              background: options.color,
            },
          ]
        : [],
    hitTest: (x, y) => {
      if (options.id === null || !options.lineVisible || drawnAt === null) return null
      const line = () =>
        options.draggable ? { id: options.id!, cursor: 'ns-resize', drag } : { id: options.id!, cursor: 'pointer' }
      if (tagBox && y >= tagBox.top && y <= tagBox.bottom && x >= tagBox.left && x <= tagBox.right) {
        const chip = tagBox.chips.find((item) => x >= item.left && x <= item.right)
        if (chip) return chip.interactive ? { id: `${options.id}:${chip.key}`, cursor: 'pointer' } : null
        if (tagBox.closeFrom !== null && x >= tagBox.closeFrom) return { id: `${options.id}:close`, cursor: 'pointer' }
        return options.tagClickable ? { ...line(), id: `${options.id}:tag` } : line()
      }
      return Math.abs(y - drawnAt) > HIT_PX ? null : line()
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  return {
    primitive,
    /** 标签条在这一帧里的位置（窗格内 CSS 像素）；没有标签条、在别的窗格、画在窗格外是 null。成交箭头的文字据此躲开。 */
    tagRect(scope: PrimitiveScope): { left: number; right: number; top: number; bottom: number } | null {
      if (!options.tag || !options.lineVisible || options.pane !== 'main') return null
      const y = scope.y(options.price)
      const layout = layoutTag(scope, options, y)
      if (!layout) return null
      const dpr = scope.dpr
      return {
        left: layout.origin / dpr,
        right: (layout.left + layout.width) / dpr,
        top: layout.top / dpr,
        bottom: (layout.top + layout.height) / dpr,
      }
    },
    options: () => ({ ...options }),
    applyOptions(patch: Partial<PriceLineOptions>) {
      options = { ...options, ...patch }
      host?.requestUpdate()
    },
    subscribeDrag(listener: (event: PriceLineDragEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
