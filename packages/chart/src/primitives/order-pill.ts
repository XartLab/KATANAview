// SPDX-License-Identifier: AGPL-3.0-only
// 价格线的委托药丸与虚线小块（照 TradingView 2026-12 版图上的委托，用户 2026-12-18 的截图）：
// 平时是一颗空心药丸 [数量 │ 买 限价 ▸]，尖头朝价格轴，虚线拉到轴上；悬停时左段填色露出 ⠿ 握把、药丸左边露出 ⊖、线上露出一个把手点；
// 改价待定时左边是 ⟲ 放回、✓ 确认两颗圆钮（新出现的弹出来），药丸上下是虚线的 TP / SL 小块，按住往外拖出止盈止损。
// 这里只量与画（窗格内，设备像素画、CSS 像素回报命中范围），状态与补间在 price-line.ts。

import type { PrimitiveScope } from './primitive'
import { readableOn, scaleFont, withAlpha } from '../render/canvas'

/** 药丸左边的圆钮：revert ⟲ 放回原价、confirm ✓ 确认（实心）。命中 id 是「线 id:key」。 */
export type PriceLineButton = { key: string; icon: 'revert' | 'confirm' }
/** 药丸（或标签条）上下的虚线小块：拖它是把手（事件带 handle = key）。always 一直露着，否则悬停才露。 */
export type PriceLineGhost = { key: string; text: string; color: string; at: 'above' | 'below'; always?: boolean }

/** CSS 像素。rightGap 比标签条的大：尖头与价格轴之间要放下线上的把手点，又不压宿主在轴边上的「+」（约占右边 4 到 22px）。 */
export const PILL = {
  height: 20,
  pad: 6,
  grip: 12,
  tip: 7,
  radius: 3,
  gap: 4,
  button: 18,
  cancel: 16,
  rightGap: 44,
  dotFromRight: 31,
  dotRadius: 3.5,
  ghostHeight: 15,
  ghostGap: 3,
  font: 11,
  weight: 600,
}

type Box = { left: number; right: number; top: number; bottom: number }
export type PillBox = Box & {
  grip: { left: number; right: number }
  cancel: { cx: number; cy: number; r: number } | null
  buttons: { key: string; cx: number; cy: number; r: number }[]
  dot: { cx: number; cy: number }
}
export type GhostBox = Box & { key: string }

export type PillText = {
  body: string
  title: string
  offset: number
  cancel: boolean
  alwaysShowClose?: boolean
  buttons: readonly PriceLineButton[]
}

const fontOf = (scope: PrimitiveScope) =>
  scaleFont(`${PILL.weight} ${PILL.font}px ${scope.options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')}`, scope.dpr)

/** 药丸与它周围的东西摆在哪（CSS 像素）：只量不画；在窗格外是 null。 */
export function layoutPill(scope: PrimitiveScope, pill: PillText, y: number): PillBox | null {
  if (y < -PILL.height || y > scope.height + PILL.height) return null
  const { ctx, dpr } = scope
  ctx.font = fontOf(scope)
  const measure = (text: string) => (text ? ctx.measureText(text).width / dpr + 2 * PILL.pad : 0)
  const width = PILL.grip + measure(pill.body) + measure(pill.title) + PILL.tip
  const right = Math.round(scope.width - PILL.rightGap - pill.offset)
  const left = right - width
  const top = Math.round(y - PILL.height / 2)
  const bottom = top + PILL.height
  // 最后一颗挨着药丸（照 TradingView：⟲ ✓ [药丸]，确认离手最近）
  let edge = left - PILL.gap
  const buttons = [...pill.buttons].reverse().map((button) => {
    const r = PILL.button / 2
    const cx = edge - r
    edge = cx - r - PILL.gap
    return { key: button.key, cx, cy: y, r }
  })
  const cancel =
    pill.cancel && buttons.length === 0 ? { cx: left - PILL.gap - PILL.cancel / 2, cy: y, r: PILL.cancel / 2 } : null
  return {
    left,
    right,
    top,
    bottom,
    grip: { left, right: left + PILL.grip + measure(pill.body) },
    cancel,
    buttons,
    dot: { cx: scope.width - PILL.dotFromRight - pill.offset, cy: y },
  }
}

/** 虚线小块摆在哪：靠 anchor 的左边，TP 在上、SL 在下；dragged 给了的那一块挪到拖到的 y。 */
export function layoutGhosts(
  scope: PrimitiveScope,
  ghosts: readonly PriceLineGhost[],
  anchor: Box,
  dragged: { key: string; y: number } | null,
): GhostBox[] {
  const { ctx, dpr } = scope
  ctx.font = fontOf(scope)
  return ghosts.map((ghost) => {
    const width = ctx.measureText(ghost.text).width / dpr + 2 * PILL.pad
    const center =
      dragged?.key === ghost.key
        ? dragged.y
        : ghost.at === 'above'
          ? anchor.top - PILL.ghostGap - PILL.ghostHeight / 2
          : anchor.bottom + PILL.ghostGap + PILL.ghostHeight / 2
    const top = Math.round(center - PILL.ghostHeight / 2)
    return { key: ghost.key, left: anchor.left, right: anchor.left + width, top, bottom: top + PILL.ghostHeight }
  })
}

/** 药丸的外形：左边圆角，右边收成尖头。 */
function pillPath(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  right: number,
  bottom: number,
  tip: number,
  radius: number,
) {
  const mid = (top + bottom) / 2
  ctx.beginPath()
  ctx.moveTo(left + radius, top)
  ctx.lineTo(right - tip, top)
  ctx.lineTo(right, mid)
  ctx.lineTo(right - tip, bottom)
  ctx.lineTo(left + radius, bottom)
  ctx.arcTo(left, bottom, left, bottom - radius, radius)
  ctx.lineTo(left, top + radius)
  ctx.arcTo(left, top, left + radius, top, radius)
  ctx.closePath()
}

function circle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
}

/** ⟲：四分之三圈的弧，起点带箭头。 */
function drawRevert(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string) {
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.arc(cx, cy, 4.5 * s, -Math.PI * 0.9, Math.PI * 0.6)
  ctx.stroke()
  const ax = cx + 4.5 * s * Math.cos(-Math.PI * 0.9)
  const ay = cy + 4.5 * s * Math.sin(-Math.PI * 0.9)
  ctx.beginPath()
  ctx.moveTo(ax - 2.5 * s, ay - 1.5 * s)
  ctx.lineTo(ax, ay)
  ctx.lineTo(ax + 0.5 * s, ay - 3 * s)
  ctx.stroke()
}

function drawCheck(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string) {
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.moveTo(cx - 4 * s, cy)
  ctx.lineTo(cx - 1.2 * s, cy + 3 * s)
  ctx.lineTo(cx + 4.2 * s, cy - 3 * s)
  ctx.stroke()
}

/** ⠿：两列三行的点。 */
function drawGrip(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string) {
  ctx.fillStyle = color
  for (const dx of [-1.6, 1.6])
    for (const dy of [-3.2, 0, 3.2]) {
      circle(ctx, cx + dx * s, cy + dy * s, 0.9 * s)
      ctx.fill()
    }
}

/**
 * 画药丸。reveal 0–1 是悬停露出的进度（左段填色、握把、⊖、把手点按它淡入）；pops 是每颗圆钮的出场进度（0–1，从 0.6 倍放大到原大）；
 * lift 0–1 是拖着时的托起（加一圈投影，松手落回）；dashed 是改价待定（外框画成虚线）。
 */
export function drawPill(
  scope: PrimitiveScope,
  box: PillBox,
  pill: PillText,
  look: { color: string; reveal: number; pops: readonly number[]; lift: number; dashed: boolean },
) {
  const { ctx, dpr } = scope
  const background = scope.options.colors.background
  const { color, reveal } = look
  const d = (value: number) => Math.round(value * dpr)
  const left = d(box.left)
  const right = d(box.right)
  const top = d(box.top)
  const bottom = d(box.bottom)
  const tip = PILL.tip * dpr
  const radius = PILL.radius * dpr
  const line = Math.max(1, dpr)
  ctx.save()
  if (look.lift > 0) {
    ctx.shadowColor = withAlpha('#000000', 0.45 * look.lift)
    ctx.shadowBlur = 8 * dpr * look.lift
    ctx.shadowOffsetY = 2 * dpr * look.lift
  }
  ctx.fillStyle = background
  pillPath(ctx, left, top, right, bottom, tip, radius)
  ctx.fill()
  ctx.restore()
  const gripRight = d(box.grip.right)
  if (reveal > 0) {
    ctx.save()
    pillPath(ctx, left, top, right, bottom, tip, radius)
    ctx.clip()
    ctx.fillStyle = withAlpha(color, reveal)
    ctx.fillRect(left, top, gripRight - left, bottom - top)
    ctx.restore()
  }
  ctx.font = fontOf(scope)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const mid = (top + bottom) / 2
  const onFill = readableOn(color)
  if (reveal > 0) {
    ctx.globalAlpha *= reveal
    drawGrip(ctx, left + (PILL.grip * dpr) / 2 + dpr, mid, dpr, onFill)
    ctx.globalAlpha /= reveal
  }
  let cursor = left + PILL.grip * dpr
  if (pill.body) {
    ctx.fillStyle = reveal > 0.5 ? onFill : color
    ctx.fillText(pill.body, cursor + PILL.pad * dpr, mid + dpr * 0.5)
    cursor = gripRight
    ctx.strokeStyle = withAlpha(color, 0.6)
    ctx.lineWidth = line
    ctx.beginPath()
    ctx.moveTo(cursor + 0.5, top + 4 * dpr)
    ctx.lineTo(cursor + 0.5, bottom - 4 * dpr)
    ctx.stroke()
  }
  if (pill.title) {
    ctx.fillStyle = color
    ctx.fillText(pill.title, cursor + PILL.pad * dpr, mid + dpr * 0.5)
  }
  ctx.strokeStyle = color
  ctx.lineWidth = line
  ctx.setLineDash(look.dashed ? [3 * dpr, 2 * dpr] : [])
  pillPath(ctx, left + 0.5, top + 0.5, right - 0.5, bottom - 0.5, tip, radius)
  ctx.stroke()
  ctx.setLineDash([])
  if (box.cancel && (pill.alwaysShowClose || reveal > 0)) {
    const { cx, cy, r } = box.cancel
    ctx.save()
    if (!pill.alwaysShowClose) ctx.globalAlpha *= reveal
    ctx.fillStyle = background
    circle(ctx, cx * dpr, cy * dpr, r * dpr)
    ctx.fill()
    ctx.strokeStyle = color
    ctx.stroke()
    ctx.beginPath()
    // 常驻按钮用 × 区别于数量减号，斜线的端点留在原有图标的包围盒内。
    const d = 3.5 * dpr
    const dy = pill.alwaysShowClose ? d : 0
    ctx.moveTo(cx * dpr - d, cy * dpr - dy)
    ctx.lineTo(cx * dpr + d, cy * dpr + dy)
    if (pill.alwaysShowClose) {
      ctx.moveTo(cx * dpr - d, cy * dpr + dy)
      ctx.lineTo(cx * dpr + d, cy * dpr - dy)
    }
    ctx.stroke()
    ctx.restore()
  }
  box.buttons.forEach((button, index) => {
    const pop = look.pops[index] ?? 1
    if (pop <= 0) return
    const kind = pill.buttons.find((item) => item.key === button.key)?.icon
    const scale = 0.6 + 0.4 * pop
    const cx = button.cx * dpr
    const cy = button.cy * dpr
    ctx.save()
    ctx.globalAlpha *= Math.min(1, pop * 1.5)
    ctx.lineWidth = Math.max(1, 1.5 * dpr)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    circle(ctx, cx, cy, button.r * dpr * scale)
    ctx.fillStyle = kind === 'confirm' ? color : background
    ctx.fill()
    ctx.strokeStyle = color
    ctx.stroke()
    if (kind === 'confirm') drawCheck(ctx, cx, cy, dpr * scale, readableOn(color))
    else drawRevert(ctx, cx, cy, dpr * scale, color)
    ctx.restore()
  })
  if (reveal > 0) {
    ctx.globalAlpha *= reveal
    ctx.fillStyle = color
    circle(ctx, box.dot.cx * dpr, box.dot.cy * dpr, PILL.dotRadius * dpr)
    ctx.fill()
    ctx.globalAlpha /= reveal
  }
}

/**
 * 画虚线小块。shown 是露出的进度（0–1）；拖着的那一块整块不透明，另从 anchor 的边上拉一条竖的虚线到它（预览线拉长）。
 */
export function drawGhosts(
  scope: PrimitiveScope,
  ghosts: readonly PriceLineGhost[],
  boxes: readonly GhostBox[],
  anchor: Box,
  shown: number,
  dragged: string | null,
) {
  const { ctx, dpr } = scope
  ctx.font = fontOf(scope)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const radius = PILL.radius * dpr
  boxes.forEach((box, index) => {
    const ghost = ghosts[index]
    const alpha = dragged === ghost.key ? 1 : ghost.always ? 1 : shown
    if (alpha <= 0) return
    const left = Math.round(box.left * dpr)
    const right = Math.round(box.right * dpr)
    const top = Math.round(box.top * dpr)
    const bottom = Math.round(box.bottom * dpr)
    ctx.save()
    ctx.globalAlpha *= alpha
    ctx.lineWidth = Math.max(1, dpr)
    ctx.strokeStyle = ghost.color
    if (dragged === ghost.key) {
      const x = Math.round((left + right) / 2) + 0.5
      const from = ghost.at === 'above' ? Math.round(anchor.top * dpr) : Math.round(anchor.bottom * dpr)
      const to = from > bottom ? bottom : top
      ctx.setLineDash([2 * dpr, 2 * dpr])
      ctx.beginPath()
      ctx.moveTo(x, from)
      ctx.lineTo(x, to)
      ctx.stroke()
    }
    ctx.fillStyle = scope.options.colors.background
    ctx.beginPath()
    ctx.roundRect(left, top, right - left, bottom - top, radius)
    ctx.fill()
    ctx.setLineDash([2 * dpr, 2 * dpr])
    ctx.beginPath()
    ctx.roundRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1, radius)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = ghost.color
    ctx.fillText(ghost.text, (left + right) / 2, (top + bottom) / 2 + dpr * 0.5)
    ctx.restore()
  })
}
