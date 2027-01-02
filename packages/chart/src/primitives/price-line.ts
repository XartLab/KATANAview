// SPDX-License-Identifier: AGPL-3.0-only
// 价格线（照 lightweight-charts 的 createPriceLine）：委托、持仓、告警这类横线。基于可画层：线画在中层，标签进价格轴跟其他标签一起让位；
// 给了 id 的线在上下 4px 内能命中（悬停变手形，单击事件的 hovered 是这个 id）。开了 draggable 的线能上下拖着改价
// （照 TradingView 的委托线、告警线：拖的时候线和价格标签跟着走，价格按图的精度取整；松手才算数，Esc 放回原处），
// 拖动的每一步经 subscribeDrag 告诉宿主，宿主在 end 时把新价存下来。
// 开了 tag 的线在线上多画一块标签条（照 TradingView 的委托线、持仓线：[名字 | 数量或盈亏 | ✕]）；closable 的标签条末尾有个 ✕，
// 命中它的 id 是「线 id:close」，单击事件的 hovered 带着它，宿主据此撤单、平仓。draggable 给 'out' 时线自己不动：从线上按住往外拖
// （照 TradingView 把止盈止损从持仓线上拖出来），拖到哪一价由 subscribeDrag 的每一步报给宿主，宿主在 end 时决定做什么。
// 标签条左边的小块开了 draggable 就是把手（照 TradingView 新版：从标签条上的 TP / SL 块往外拖出止盈止损）：跟 'out' 一样线不动，
// 事件带 handle（块的 key）。step 给了最小价位，拖到的价吸附到它的整数倍。glideTo 让线滑到新价（改单没成、放回原处时用），
// 不是一下跳过去；opacity 把整条线连标签条调淡（改单在途），变的时候按悬停的曲线淡过去。
// tagStyle 'pill' 是委托药丸（照 TradingView 2026-12 版，画法在 order-pill.ts）：悬停 120ms 露出握把、⊖ 与线上的把手点，拖着托起、松手落回；
// buttons 是药丸左边的圆钮（改价待定的 ⟲ ✓，新的按弹簧弹出来），ghosts 是上下的虚线小块（TP / SL 把手，拖的时候拉出竖的预览线），
// 两种标签条都能带 ghosts。

import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'
import { readableOn, scaleFont, strokeRow, withAlpha } from '../render/canvas'
import type { LineStyle } from '../model/types'
import { frameDt, HOVER, Ramp, SNAPPY, springStep } from '../motion/motion'
import {
  drawGhosts,
  drawPill,
  layoutGhosts,
  layoutPill,
  type GhostBox,
  type PillBox,
  type PriceLineButton,
  type PriceLineGhost,
} from './order-pill'

export type { PriceLineButton, PriceLineGhost } from './order-pill'

// 用十进制移动小数点，避免 1.005 / 0.01 略小于 100.5，也兼容 2.5e-7 这样的步长。
function shiftDecimal(value: number, places: number): number {
  const [digits, exponent = '0'] = String(value).split('e')
  return Number(`${digits}e${Number(exponent) + places}`)
}

function snapToStep(raw: number, step: number): number {
  const [digits, exponent = '0'] = String(step).split('e')
  const places = (digits.split('.')[1]?.length ?? 0) - Number(exponent)
  const units = Number(digits.replace('.', ''))
  const ticks = Math.round(shiftDecimal(raw, places) / units)
  return shiftDecimal(ticks * units, -places)
}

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
  /** 能按住往外拖（把手）：拖动事件带 handle = key，线自己不动。 */
  draggable?: boolean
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
  /** 可关闭的委托药丸常驻 ×，无需先悬停。待确认、撤销按钮和拖动中仍隐藏。 */
  alwaysShowClose?: boolean
  tagAlign: 'left' | 'right'
  /** 标签条离它贴着的那一边（右对齐是价格轴、左对齐是窗格左边）再挪开多少 CSS 像素（照 ATAS Position › Offset）。 */
  tagOffset: number
  /** 标签条（药丸）上下挪开多少 CSS 像素（正数往下）：线仍画在准确的价上，只有标签让开别的标签；宿主按各条线的标签是否叠在一起算。 */
  tagShift: number
  /** 标签条第二段（盈亏、数量那一段）的底色；null 用图的背景色。 */
  tagBackground: string | null
  /** 点标签条的名字块或第二段报 `${id}:tag`（宿主用它切换盈亏单位）；按住拖动照旧是拖这条线。 */
  tagClickable: boolean
  chips: readonly PriceLineChip[]
  /** 拖到的价吸附到它的整数倍（最小价位）；0 是只按图的精度取整。 */
  step: number
  /** 整条线连标签条的不透明度（0–1）。 */
  opacity: number
  /** 标签条的样子：'bar' 是 [名字 | 第二段 | ✕]；'pill' 是委托药丸 [数量 │ 名字 ▸]（closable 的药丸悬停露出 ⊖，命中 id 同 ✕）。 */
  tagStyle: 'bar' | 'pill'
  /** 药丸左边的圆钮（改价待定）；有圆钮时不露 ⊖。 */
  buttons: readonly PriceLineButton[]
  /** 标签条上下的虚线小块（把手）。 */
  ghosts: readonly PriceLineGhost[]
  /** 药丸外框画成虚线（改价待定、还没生效）。 */
  tagDashed: boolean
}
export type PriceLineInput = Partial<PriceLineOptions> & Pick<PriceLineOptions, 'price' | 'color'>
/** 拖动的一步：start 按住挪动的第一下，move 每一步，end 松手（price 是新价），cancel 放回原处（price 是原来的价）；拖的是把手时 handle 是它的 key。 */
export type PriceLineDragEvent = { phase: 'start' | 'move' | 'end' | 'cancel'; price: number; handle?: string }
export type PriceLine = {
  applyOptions(patch: Partial<PriceLineOptions>): void
  options(): PriceLineOptions
  /** 拖动这条线的每一步；返回退订函数。 */
  subscribeDrag(listener: (event: PriceLineDragEvent) => void): () => void
  /** 滑到新价（弹簧，不回弹过头）；拖着的时候不滑。 */
  glideTo(price: number): void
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
  alwaysShowClose: false,
  tagAlign: 'left',
  tagOffset: 0,
  tagShift: 0,
  tagBackground: null,
  tagClickable: false,
  chips: [],
  step: 0,
  opacity: 1,
  tagStyle: 'bar',
  buttons: [],
  ghosts: [],
  tagDashed: false,
} as const
/**
 * 滑动的弹簧：刚度 600、阻尼 2√600 ≈ 49（临界阻尼，不过冲），约 250ms 走完九成九。改单没成放回原处要快（gestures：snap-back is fast），
 * 又不能一下跳过去看不出发生了什么。
 */
const GLIDE = { stiffness: 600, damping: 49, restPx: 0.25 }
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
  /** 标签条上次画到的位置，命中测试用；没画是 null。药丸画的是 pillBox；伸进图里的价格轴标题段是 axisTitleBox。 */
  let tagBox: TagBox | null = null
  let pillBox: PillBox | null = null
  let ghostBoxes: GhostBox[] = []
  let axisTitleBox: { left: number; right: number; top: number; bottom: number } | null = null
  /** 拖动开始时的价，取消时放回去。 */
  let origin: number | null = null
  /** 'out' 模式与把手拖到的价（线自己不动，松手时报这个）；dragHandle 是正拖着的把手。 */
  let reached: number | null = null
  let dragHandle: string | null = null
  /** 画出来的价：滑动中跟 options.price 不一样；velocity 是价 / 秒。 */
  let shown = options.price
  let velocity = 0
  let lastDraw: number | null = null
  /** 悬停在这条线（含它的标签条、圆钮、小块）上。 */
  let hovered = false
  /**
   * ⊖ 能不能露：圆钮（⟲ ✓）在的时候不露；圆钮收起时指针还在线上，也要等指针离开一次再露。
   * ⊖ 跟 ⟲ 在同一个位置，撤销窗口刚好到点时点 ⟲ 不能点成撤单（2026-12-18 走查撞到：晚点了 ⟲，单被撤了）。
   */
  let cancelArmed = options.buttons.length === 0
  const reveal = new Ramp(0, HOVER.ms, HOVER.ease)
  const lift = new Ramp(0, HOVER.ms, HOVER.ease)
  const fade = new Ramp(options.opacity, HOVER.ms, HOVER.ease)
  /** 每颗圆钮的出场弹簧（0 → 1）。 */
  const pops = new Map<string, { value: number; velocity: number }>()
  let popAt: number | null = null
  const snap = (raw: number) => {
    const step = options.step
    // 指定了最小价位时只按它吸附，价轴显示的小数位可能比实际步长少。
    return step > 0 ? snapToStep(raw, step) : Number(raw.toFixed(precision))
  }
  const makeDrag = (handle?: string) => {
    const out = handle !== undefined || options.draggable === 'out'
    const tagged = (event: PriceLineDragEvent): PriceLineDragEvent =>
      handle === undefined ? event : { ...event, handle }
    return {
      move(_x: number, y: number) {
        if (!priceAt) return
        if (origin === null) {
          origin = options.price
          shown = options.price
          velocity = 0
          dragHandle = handle ?? null
          emit(tagged({ phase: 'start', price: options.price }))
        }
        const price = snap(priceAt(y))
        if (out) {
          if (!(price > 0) || price === reached) return
          reached = price
          host?.requestUpdate()
          emit(tagged({ phase: 'move', price }))
          return
        }
        if (!(price > 0) || price === options.price) return
        // 跟手是 1:1：拖的时候直接到位，不走弹簧
        options = { ...options, price }
        shown = price
        velocity = 0
        host?.requestUpdate()
        emit({ phase: 'move', price })
      },
      end() {
        if (origin === null) return
        const price = out ? (reached ?? origin) : options.price
        origin = null
        reached = null
        dragHandle = null
        host?.requestUpdate()
        emit(tagged({ phase: 'end', price }))
      },
      cancel() {
        if (origin === null) return
        const price = origin
        origin = null
        reached = null
        dragHandle = null
        if (!out) options = { ...options, price }
        host?.requestUpdate()
        emit(tagged({ phase: 'cancel', price }))
      },
    }
  }
  const drag = makeDrag()
  /** 弹簧走一帧；还在动返回 true。 */
  const stepGlide = (now: number, pxPerPrice: number) => {
    const target = options.price
    if (shown === target) return false
    const dt = lastDraw === null ? 1 / 60 : Math.min(Math.max(now - lastDraw, 0), 50) / 1000
    // 显式积分要小步走才稳：一帧拆成不超过 4ms 的几步（卡顿时一帧按 50ms 算也不振荡）
    const steps = Math.max(1, Math.ceil(dt / 0.004))
    for (let i = 0; i < steps; i += 1) {
      const h = dt / steps
      velocity += (-GLIDE.stiffness * (shown - target) - GLIDE.damping * velocity) * h
      shown += velocity * h
    }
    if (Math.abs(shown - target) * pxPerPrice < GLIDE.restPx && Math.abs(velocity) * pxPerPrice < 10) {
      shown = target
      velocity = 0
      return false
    }
    return true
  }
  /** 圆钮的弹簧走一帧：新出现的从 0 起，没了的删掉；还在动返回 true。 */
  const stepPops = (now: number) => {
    const keys = new Set(options.buttons.map((button) => button.key))
    for (const key of pops.keys()) if (!keys.has(key)) pops.delete(key)
    const dt = popAt === null ? 1 / 60 : frameDt(now - popAt)
    popAt = now
    let moving = false
    for (const key of keys) {
      const state = pops.get(key) ?? { value: 0, velocity: 0 }
      pops.set(key, state)
      if (springStep(state, 1, SNAPPY, dt)) moving = true
    }
    if (!moving) popAt = null
    return moving
  }
  const hasPill = () => options.tag && options.tagStyle === 'pill'
  const animating = (now: number) =>
    reveal.moving(now) || lift.moving(now) || fade.moving(now) || [...pops.values()].some((pop) => pop.value !== 1)
  const primitive: ChartPrimitive = {
    get pane() {
      return options.pane
    },
    draw(scope) {
      priceAt = scope.priceAt
      precision = scope.precision
      const now = scope.now
      const pxPerPrice = Math.abs(scope.y(options.price + 1) - scope.y(options.price))
      const moving = origin === null && stepGlide(now, pxPerPrice)
      if (origin !== null) shown = options.price
      lastDraw = now
      drawnAt = scope.y(shown)
      const dragging = origin !== null
      reveal.set(hovered || dragging || options.buttons.length > 0 ? 1 : 0, now)
      lift.set(dragging && dragHandle === null ? 1 : 0, now)
      fade.set(options.opacity, now)
      stepPops(now)
      const { ctx } = scope
      const alpha = ctx.globalAlpha
      const opacity = fade.value(now)
      if (opacity < 1) ctx.globalAlpha = alpha * Math.max(0, opacity)
      const drawn = { ...options, price: shown }
      if (options.lineVisible)
        strokeRow(ctx, scope.dpr, scope.width, drawnAt, options.color, options.lineWidth, options.lineStyle)
      tagBox = null
      pillBox = null
      ghostBoxes = []
      if (options.tag && options.lineVisible) {
        const shownReveal = reveal.value(now)
        const pill = {
          body: options.body,
          title: options.title,
          offset: options.tagOffset,
          cancel: options.closable && cancelArmed && !dragging,
          alwaysShowClose: options.alwaysShowClose,
          buttons: options.buttons,
        }
        if (hasPill()) {
          pillBox = layoutPill(scope, pill, drawnAt + options.tagShift)
          if (pillBox)
            drawPill(scope, pillBox, pill, {
              color: options.color,
              reveal: shownReveal,
              pops: options.buttons.map((button) => pops.get(button.key)?.value ?? 0),
              lift: lift.value(now),
              dashed: options.tagDashed,
            })
        } else tagBox = drawTag(scope, drawn, drawnAt + options.tagShift)
        const anchor = pillBox ?? tagBox
        if (anchor && Math.abs(options.tagShift) > 2 && drawnAt >= -20 && drawnAt <= scope.height + 20) {
          // 标签让位偏离真实价位时，用细折线指回原价格线，避免张冠李戴。
          const dpr = scope.dpr
          const rightSide = hasPill() || options.tagAlign === 'right'
          const fromX = rightSide ? anchor.right : anchor.left
          const elbowX = hasPill()
            ? pillBox!.dot.cx
            : rightSide
              ? Math.min(scope.width - 8, anchor.right + 5)
              : Math.max(8, anchor.left - 10)
          const midY = (anchor.top + anchor.bottom) / 2
          const sx = Math.round(fromX * dpr) + 0.5
          const ex = Math.round(elbowX * dpr) + 0.5
          const sy = Math.round(midY * dpr) + 0.5
          const ey = Math.round(drawnAt * dpr) + 0.5
          ctx.save()
          ctx.strokeStyle = withAlpha(options.color, 0.78)
          ctx.lineWidth = Math.max(1, Math.floor(dpr))
          ctx.setLineDash([])
          ctx.beginPath()
          ctx.moveTo(sx, sy)
          ctx.lineTo(ex, sy)
          ctx.lineTo(ex, ey)
          ctx.stroke()
          ctx.fillStyle = options.color
          ctx.beginPath()
          ctx.arc(ex, ey, 2 * dpr, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        }
        if (anchor && options.ghosts.length > 0) {
          const pulled = dragHandle !== null && reached !== null ? { key: dragHandle, y: scope.y(reached) } : null
          ghostBoxes = layoutGhosts(scope, options.ghosts, anchor, pulled)
          drawGhosts(scope, options.ghosts, ghostBoxes, anchor, shownReveal, pulled?.key ?? null)
        }
      }
      ctx.globalAlpha = alpha
      if (moving) host?.requestUpdate()
      else lastDraw = null
    },
    animating,
    axisLabels: (scope) => {
      if (!options.axisLabelVisible) {
        axisTitleBox = null
        return []
      }
      // 标签条贴右时名字已经在标签条里，轴上只写价（轴标签的名字会向左伸出来盖住 ✕）；药丸同样
      const title =
        (options.tagAlign === 'right' || options.tagStyle === 'pill') && options.tag
          ? undefined
          : options.title || undefined
      if (!title) axisTitleBox = null
      return [
        {
          price: shown,
          text: scope.format(shown),
          title,
          background: options.color,
          ...(title
            ? {
                onPlaced: (box) => {
                  axisTitleBox = box
                },
              }
            : {}),
        },
      ]
    },
    hitTest: (x, y) => {
      if (options.id === null || !options.lineVisible || drawnAt === null) return null
      const id = options.id
      const line = () => (options.draggable ? { id, cursor: 'ns-resize', drag } : { id, cursor: 'pointer' })
      const inside = (box: { left: number; right: number; top: number; bottom: number }) =>
        y >= box.top && y <= box.bottom && x >= box.left && x <= box.right
      // 小块与标签之间隔着几像素：悬停时这一条（标签那么宽）算在小块里，指针从药丸斜着往小块挪不会半路掉出悬停、小块跟着收起
      const anchor = pillBox ?? tagBox
      const gapOf = (box: GhostBox) =>
        !anchor || !hovered
          ? null
          : box.bottom <= anchor.top
            ? { left: anchor.left, right: anchor.right, top: box.bottom, bottom: anchor.top }
            : box.top >= anchor.bottom
              ? { left: anchor.left, right: anchor.right, top: anchor.bottom, bottom: box.top }
              : null
      const ghost = ghostBoxes.find((box) => {
        const gap = gapOf(box)
        return inside(box) || (gap !== null && inside(gap))
      })
      if (ghost) {
        const visible = hovered || options.ghosts.find((item) => item.key === ghost.key)?.always === true
        if (visible) return { id: `${id}:${ghost.key}`, cursor: 'ns-resize', drag: makeDrag(ghost.key) }
      }
      if (pillBox) {
        const near = (c: { cx: number; cy: number; r: number }) => Math.hypot(x - c.cx, y - c.cy) <= c.r + 1
        const button = pillBox.buttons.find(near)
        if (button) return { id: `${id}:${button.key}`, cursor: 'pointer' }
        // 常驻的 × 从首帧就能点。悬停型 ⊖ 沿用原来的命中范围。
        if (
          pillBox.cancel &&
          options.closable &&
          cancelArmed &&
          origin === null &&
          (options.alwaysShowClose || hovered) &&
          x >= pillBox.cancel.cx - pillBox.cancel.r &&
          x < pillBox.left &&
          near({ ...pillBox.cancel, r: pillBox.cancel.r + 2 })
        )
          return options.alwaysShowClose
            ? { id: `${id}:close`, cursor: 'pointer', part: 'button' }
            : { id: `${id}:close`, cursor: 'pointer' }
        if (inside(pillBox))
          return { ...(options.tagClickable ? { ...line(), id: `${id}:tag` } : line()), part: 'button' }
        return Math.abs(y - drawnAt) > HIT_PX ? null : { ...line(), part: 'line' }
      }
      if (tagBox && inside(tagBox)) {
        const chip = tagBox.chips.find((item) => x >= item.left && x <= item.right)
        if (chip) {
          const handle = options.chips.find((item) => item.key === chip.key)?.draggable === true
          if (handle) return { id: `${id}:${chip.key}`, cursor: 'ns-resize', drag: makeDrag(chip.key), part: 'button' }
          return chip.interactive ? { id: `${id}:${chip.key}`, cursor: 'pointer', part: 'button' } : null
        }
        if (tagBox.closeFrom !== null && x >= tagBox.closeFrom) return { id: `${id}:close`, cursor: 'pointer' }
        const hit = options.tagClickable ? { ...line(), id: `${id}:tag` } : line()
        return options.draggable ? { ...hit, part: 'button' } : hit
      }
      if (axisTitleBox && inside(axisTitleBox)) return { ...line(), part: 'button' }
      if (Math.abs(y - drawnAt) > HIT_PX) return null
      return options.draggable ? { ...line(), part: 'line' } : line()
    },
    crosshairGaps: () => {
      if (!pillBox || !(hovered || origin !== null)) return []
      const left = Math.min(
        pillBox.left,
        ...pillBox.buttons.map((button) => button.cx - button.r),
        ...(pillBox.cancel && (options.alwaysShowClose || hovered) ? [pillBox.cancel.cx - pillBox.cancel.r] : []),
      )
      return [{ left, top: pillBox.top, right: pillBox.right, bottom: pillBox.bottom }]
    },
    hoverChanged(next) {
      const id = options.id
      const over = id !== null && next !== null && (next === id || next.startsWith(`${id}:`))
      if (over === hovered) return
      hovered = over
      if (!over && options.buttons.length === 0) cancelArmed = true
      host?.requestUpdate()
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
      const y = scope.y(options.price) + options.tagShift
      if (hasPill()) {
        const box = layoutPill(
          scope,
          { body: options.body, title: options.title, offset: options.tagOffset, cancel: false, buttons: [] },
          y,
        )
        return box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom } : null
      }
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
      if (options.buttons.length > 0) cancelArmed = false
      else if (!hovered) cancelArmed = true
      // 直接改价是到位（台账更新、拖动）；要滑过去用 glideTo
      if (patch.price !== undefined) {
        shown = patch.price
        velocity = 0
      }
      host?.requestUpdate()
    },
    glideTo(price: number) {
      if (origin !== null) return
      if (drawnAt === null) shown = price
      options = { ...options, price }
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
