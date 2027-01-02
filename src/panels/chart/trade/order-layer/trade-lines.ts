// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineChip, PriceLineDragEvent, PriceLineGhost, PriceLineInput } from '@katanaview/chart'
import { pillLook } from './pill-state'
import type { OrderLayerPorts } from './order-layer-contract'
import { DRAFT_LINE, type LineTone, type TradeLineSpec } from '../trade-overlay'

// 图上的交易线（#253）跟台账对上：多的摘掉、少的加上、价或标签变了的改（跟 alert-lines.ts 一个路数）。
// 拖着的那条线不被台账的更新顶回去（回放里浮动盈亏每 250ms 变一次，线正被按住时不能把价放回原处）；hold 是改价待定、提交中，同样按住。
// 委托线画成药丸（照 TradingView 2026-12 版），持仓线是标签条；持仓的 TP / SL 把手是标签条上下的虚线小块，跟药丸改价待定时的一样。

export type TradeLineEntry = {
  line: PriceLine
  stop: () => void
  spec: TradeLineSpec
  dragging: boolean
  hold: boolean
  /** 避开 K 线自动增加的横向偏移；由 arrangeLines 维护，不与用户手动 offset 互相覆盖。 */
  autoOffset?: number
}
export type TradeLineColors = Record<LineTone, string>

/** 已成交的模拟保护腿仍可能带入场单号，优先按这条腿的未成交量算当前持仓盈亏。 */
export function legPnlAt(
  ports: Pick<OrderLayerPorts, 'pnlAt' | 'legPnlAt'>,
  spec: TradeLineSpec | undefined,
  price: number,
) {
  if (spec?.paperExit) return ports.pnlAt(price, spec.paperExit.qty)
  return spec && (spec.entry || spec.bracket) ? ports.legPnlAt(spec, price) : ports.pnlAt(price)
}

/** 标签条左边的小块：只剩 ⇅（持仓线的颜色）。TP / SL 把手见 ghostsOf；草稿的 ✓ ⟲ 在草稿药丸上，见 draftPill。 */
function chipsOf(spec: TradeLineSpec, colors: TradeLineColors): PriceLineChip[] {
  return spec.chips
    .filter((chip) => chip.key === 'reverse')
    .map((chip) => ({
      key: 'reverse',
      icon: 'reverse',
      color: spec.look?.line ?? colors.position,
      interactive: chip.interactive,
    }))
}

const isLeg = (key: string) => key === 'takeProfit' || key === 'stopLoss'

/** 能拖的把手从第一帧就可见、可命中。空头的止盈在低价一侧。 */
export function legGhosts(
  keys: readonly ('takeProfit' | 'stopLoss')[],
  up: string,
  down: string,
  short = false,
): PriceLineGhost[] {
  return keys.map((key) =>
    key === 'takeProfit'
      ? { key: 'tp', text: 'TP', color: up, at: short ? 'below' : 'above', always: true }
      : { key: 'sl', text: 'SL', color: down, at: short ? 'above' : 'below', always: true },
  )
}

/** 图表已经在右边画跟手的 TP / SL 把手；左边只显示当前腿的反馈，避免挡住拖动点。 */
export function legPreview(price: number, title: string, color: string): PriceLineInput {
  return { price, title, color, lineStyle: 'dashed', tag: true, tagStyle: 'bar', tagAlign: 'left' }
}

const ghostsOf = (spec: TradeLineSpec, up: string, down: string) =>
  legGhosts(
    spec.chips.filter((chip) => isLeg(chip.key) && chip.draggable).map((chip) => chip.key as 'takeProfit' | 'stopLoss'),
    up,
    down,
    (spec.entry?.side ?? spec.positionSide) === 'sell',
  )

/** 这条线的画法：持仓线实线粗一点，委托线虚线；标签条第二段的涨跌色由调用方按图的涨跌色给。 */
function inputOf(spec: TradeLineSpec, colors: TradeLineColors, themeUp: string, themeDown: string): PriceLineInput {
  // 持仓线的外观设置（#1732 F5）盖过主题色；没设的跟主题
  const up = spec.look?.up ?? themeUp
  const down = spec.look?.down ?? themeDown
  // 止盈止损按腿上色（止盈涨色、止损跌色），跟持仓标签条上下的 TP / SL 小块同色；别的委托按买卖方向
  const legColor = spec.leg === 'takeProfit' ? themeUp : spec.leg === 'stopLoss' ? themeDown : null
  return {
    price: spec.price,
    color: spec.look?.line ?? legColor ?? colors[spec.tone],
    lineStyle: spec.tone === 'position' ? 'solid' : 'dashed',
    lineWidth: spec.tone === 'position' ? 2 : 1,
    id: spec.interactive ? spec.id : null,
    title: spec.title,
    body: spec.body,
    bodyColor: spec.bodyTone === null ? null : spec.bodyTone === 'up' ? up : down,
    tag: true,
    closable: spec.interactive,
    alwaysShowClose: spec.interactive && spec.target.kind === 'order' && !spec.leg,
    draggable: spec.draggable,
    tagAlign: spec.align,
    tagOffset: spec.look?.offset ?? 0,
    tagBackground: spec.look?.background ?? null,
    tagClickable: spec.interactive && spec.look?.clickable === true,
    tagStyle: spec.tone === 'position' ? 'bar' : 'pill',
    // 挂单上的止盈止损在入场单成交前只是预定的：虚框，成交后实框
    tagDashed: spec.bracket ? !spec.bracket.armed : false,
    chips: chipsOf(spec, colors),
    ghosts: ghostsOf(spec, up, down),
    step: spec.step ?? 0,
  }
}

/**
 * 拖出来、还没确认的止盈止损草稿（#1732 F6）：跟委托药丸改价待定同一个样子（虚框、⟲ 放弃 ✓ 确认，圆钮同一套弹簧弹出），
 * 能再拖着改价；第二段写成交在那个价上的预计盈亏。
 */
export function draftPill(draft: {
  price: number
  title: string
  color: string
  body: string
  bodyColor: string | null
  step: number
}): PriceLineInput {
  const pending = pillLook({ kind: 'pending', from: draft.price, price: draft.price })
  return {
    price: draft.price,
    color: draft.color,
    lineStyle: 'dashed',
    id: DRAFT_LINE,
    title: draft.title,
    body: draft.body,
    bodyColor: draft.bodyColor,
    tag: true,
    tagStyle: 'pill',
    draggable: true,
    step: draft.step,
    buttons: pending.buttons,
    tagDashed: pending.dashed,
  }
}

/** 刚改过的止盈止损（不用确认、直接生效的那种）：那一边的药丸上留一颗 ⟲ 撤销，跟委托药丸改价后的撤销同一颗。 */
export const UNDO_BUTTONS = pillLook({ kind: 'undoable', from: 0, price: 0 }).buttons

/** 后复权时（图上的价乘了复权因子）交易线照画、能点 ✕，但都不能拖：拖到的价不是成交价（#460）。 */
export const pinTradeLines = (specs: readonly TradeLineSpec[], rescaled: boolean): TradeLineSpec[] =>
  rescaled
    ? specs.map((spec) => ({ ...spec, draggable: false, chips: spec.chips.filter((chip) => !isLeg(chip.key)) }))
    : [...specs]

export function syncTradeLines(
  entries: Map<string, TradeLineEntry>,
  specs: readonly TradeLineSpec[],
  chart: { createPriceLine(input: PriceLineInput): PriceLine },
  colors: TradeLineColors,
  look: { up: string; down: string },
  onDrag: (spec: TradeLineSpec, event: PriceLineDragEvent) => void,
): void {
  const keep = new Set(specs.map((spec) => spec.id))
  for (const [id, entry] of entries) {
    if (keep.has(id)) continue
    entry.stop()
    entry.line.remove()
    entries.delete(id)
  }
  for (const spec of specs) {
    const existing = entries.get(spec.id)
    if (existing) {
      existing.spec = spec
      const next = inputOf(spec, colors, look.up, look.down)
      const now = existing.line.options()
      const patch: Partial<PriceLineInput> = {}
      if (now.id !== next.id) patch.id = next.id
      if (now.closable !== next.closable) patch.closable = next.closable
      if (now.alwaysShowClose !== next.alwaysShowClose) patch.alwaysShowClose = next.alwaysShowClose
      if (now.price !== spec.price && !existing.dragging && !existing.hold) patch.price = spec.price
      if (now.title !== next.title) patch.title = next.title
      // 拖着、待定时第二段写的是拖到的价上的盈亏，不被台账的更新顶回数量
      const held = existing.dragging || existing.hold
      if (now.body !== next.body && !held) patch.body = next.body
      if (now.bodyColor !== next.bodyColor && !held) patch.bodyColor = next.bodyColor
      if (now.color !== next.color) patch.color = next.color
      if (now.tagAlign !== next.tagAlign) patch.tagAlign = next.tagAlign
      const desiredOffset = (next.tagOffset ?? 0) + (existing.autoOffset ?? 0)
      if (now.tagOffset !== desiredOffset) patch.tagOffset = desiredOffset
      if (now.tagBackground !== next.tagBackground) patch.tagBackground = next.tagBackground
      if (now.tagClickable !== next.tagClickable) patch.tagClickable = next.tagClickable
      // 能不能拖会变（后复权时都不能拖，#460）
      if (now.draggable !== next.draggable) patch.draggable = next.draggable
      if (now.step !== next.step) patch.step = next.step
      if (now.tagDashed !== next.tagDashed && !held) patch.tagDashed = next.tagDashed
      if (JSON.stringify(now.chips) !== JSON.stringify(next.chips)) patch.chips = next.chips
      // 把手的 at（倒置轴）与 always（拥挤自动收起为悬停显现）由 arrangeLines 动态维护，这里只比对把手的集合与颜色。
      const ghostKey = (items: readonly PriceLineGhost[] | undefined) =>
        (items ?? []).map((item) => `${item.key}|${item.text}|${item.color}`).join(',')
      if (ghostKey(now.ghosts) !== ghostKey(next.ghosts)) patch.ghosts = next.ghosts
      if (Object.keys(patch).length > 0) existing.line.applyOptions(patch)
      continue
    }
    const line = chart.createPriceLine(inputOf(spec, colors, look.up, look.down))
    const entry: TradeLineEntry = { line, spec, dragging: false, hold: false, stop: () => {} }
    entry.stop = line.subscribeDrag((event) => {
      // 从把手拉的是新线。原标签仍参与排布，行情刷新时不能跳回原价坐标盖住旁边的标签。
      if (event.phase === 'start') entry.dragging = !event.handle && entry.spec.draggable === true
      else if (event.phase !== 'move') entry.dragging = false
      onDrag(entry.spec, event)
    })
    entries.set(spec.id, entry)
  }
}
