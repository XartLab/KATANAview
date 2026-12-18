// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PriceLine, PriceLineChip, PriceLineDragEvent, PriceLineGhost, PriceLineInput } from '@katanaview/chart'
import type { LineTone, TradeLineSpec } from './trade-overlay'

// 图上的交易线（#253）跟台账对上：多的摘掉、少的加上、价或标签变了的改（跟 alert-lines.ts 一个路数）。
// 拖着的那条线不被台账的更新顶回去（回放里浮动盈亏每 250ms 变一次，线正被按住时不能把价放回原处）；hold 是改价待定、提交中，同样按住。
// 委托线画成药丸（照 TradingView 2026-12 版），持仓线是标签条；持仓的 TP / SL 把手是标签条上下的虚线小块，跟药丸改价待定时的一样。

export type TradeLineEntry = {
  line: PriceLine
  stop: () => void
  spec: TradeLineSpec
  dragging: boolean
  hold: boolean
}
export type TradeLineColors = Record<LineTone, string>

/** 标签条左边的小块：⇅ 用持仓线的颜色；草稿的「确认」用涨色、「放弃」「撤销」用持仓线的颜色（实线框）。TP / SL 把手不在这里，见 ghostsOf。 */
function chipsOf(spec: TradeLineSpec, colors: TradeLineColors, up: string): PriceLineChip[] {
  return spec.chips
    .filter((chip) => !isLeg(chip.key))
    .map((chip) =>
      chip.key === 'reverse'
        ? { key: 'reverse', icon: 'reverse', color: spec.look?.line ?? colors.position, interactive: chip.interactive }
        : chip.key === 'undo'
          ? { key: 'undo', text: t`撤销`, color: spec.look?.line ?? colors.position, interactive: chip.interactive }
          : {
              key: chip.key,
              text: chip.key === 'confirm' ? t`确认` : t`放弃`,
              color: chip.key === 'confirm' ? up : (spec.look?.line ?? colors.position),
              interactive: chip.interactive,
            },
    )
}

const isLeg = (key: string) => key === 'takeProfit' || key === 'stopLoss'

/** 止盈 / 止损把手：TP 在标签条上方（涨色），SL 在下方（跌色），悬停露出；能拖的才给。 */
export function legGhosts(keys: readonly ('takeProfit' | 'stopLoss')[], up: string, down: string): PriceLineGhost[] {
  return keys.map((key) =>
    key === 'takeProfit'
      ? { key: 'tp', text: 'TP', color: up, at: 'above' }
      : { key: 'sl', text: 'SL', color: down, at: 'below' },
  )
}

const ghostsOf = (spec: TradeLineSpec, up: string, down: string) =>
  legGhosts(
    spec.chips.filter((chip) => isLeg(chip.key) && chip.draggable).map((chip) => chip.key as 'takeProfit' | 'stopLoss'),
    up,
    down,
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
    draggable: spec.draggable,
    tagAlign: spec.align,
    tagOffset: spec.look?.offset ?? 0,
    tagBackground: spec.look?.background ?? null,
    tagClickable: spec.interactive && spec.look?.clickable === true,
    tagStyle: spec.tone === 'position' ? 'bar' : 'pill',
    chips: chipsOf(spec, colors, up),
    ghosts: ghostsOf(spec, up, down),
    step: spec.step ?? 0,
  }
}

/** 后复权时（图上的价乘了复权因子）交易线照画、能点 ✕，但都不能拖：拖到的价不是成交价（#460）。 */
export const pinTradeLines = (specs: readonly TradeLineSpec[], rescaled: boolean): TradeLineSpec[] =>
  rescaled ? specs.map((spec) => ({ ...spec, draggable: false })) : [...specs]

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
      if (now.price !== spec.price && !existing.dragging && !existing.hold) patch.price = spec.price
      if (now.title !== next.title) patch.title = next.title
      // 拖着、待定时第二段写的是拖到的价上的盈亏，不被台账的更新顶回数量
      const held = existing.dragging || existing.hold
      if (now.body !== next.body && !held) patch.body = next.body
      if (now.bodyColor !== next.bodyColor && !held) patch.bodyColor = next.bodyColor
      if (now.color !== next.color) patch.color = next.color
      if (now.tagAlign !== next.tagAlign) patch.tagAlign = next.tagAlign
      if (now.tagOffset !== next.tagOffset) patch.tagOffset = next.tagOffset
      if (now.tagBackground !== next.tagBackground) patch.tagBackground = next.tagBackground
      if (now.tagClickable !== next.tagClickable) patch.tagClickable = next.tagClickable
      // 能不能拖会变（后复权时都不能拖，#460）
      if (now.draggable !== next.draggable) patch.draggable = next.draggable
      if (now.step !== next.step) patch.step = next.step
      if (JSON.stringify(now.chips) !== JSON.stringify(next.chips)) patch.chips = next.chips
      if (JSON.stringify(now.ghosts) !== JSON.stringify(next.ghosts)) patch.ghosts = next.ghosts
      if (Object.keys(patch).length > 0) existing.line.applyOptions(patch)
      continue
    }
    const line = chart.createPriceLine(inputOf(spec, colors, look.up, look.down))
    const entry: TradeLineEntry = { line, spec, dragging: false, hold: false, stop: () => {} }
    entry.stop = line.subscribeDrag((event) => {
      if (event.phase === 'start') entry.dragging = true
      else if (event.phase !== 'move') entry.dragging = false
      onDrag(entry.spec, event)
    })
    entries.set(spec.id, entry)
  }
}
