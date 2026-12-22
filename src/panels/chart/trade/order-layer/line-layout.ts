// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, PriceLine, PriceRange } from '@katanaview/chart'
import { columnOf, LABEL_STEP, spreadLabels, type LabelSlot } from './label-spread'
import type { TicketLines } from './order-layer-contract'
import { ticketSide } from './ticket-drag'
import type { TradeLineEntry } from './trade-lines'

type Axis = Pick<ChartApi, 'visiblePriceRange' | 'priceToCoordinate' | 'coordinateToPrice'>

// 图表包 primitives/order-pill.ts 的 PILL.ghostHeight + ghostGap（2026-12-22）。
const HANDLE_SPACE = 15 + 3

/** 相同价位的挂单、持仓、票据三者共用一个价格轴。只移动标签，不动挂单的价格和线。 */
export function arrangeLines(
  chart: Axis,
  orders: ReadonlyMap<string, TradeLineEntry>,
  ticket: TicketLines,
): { outside: number; range: PriceRange | null } {
  const visible = chart.visiblePriceRange()
  if (!visible) return { outside: 0, range: null }
  const top = chart.priceToCoordinate(visible.high)
  const bottom = chart.priceToCoordinate(visible.low)
  const height = top === null || bottom === null ? 0 : Math.abs(bottom - top)
  const slots: LabelSlot[] = []
  const labels = new Map<string, PriceLine>()
  const range = { ...visible }
  let outside = 0
  const inverted = top !== null && bottom !== null && top > bottom
  const add = (id: string, line: PriceLine, moving: boolean, column: LabelSlot['column'], short = false) => {
    labels.set(id, line)
    if (moving) return
    const { price, ghosts } = line.options()
    if (!Number.isFinite(price)) return
    if (price < visible.low || price > visible.high) {
      outside++
      range.low = Math.min(range.low, price)
      range.high = Math.max(range.high, price)
      return
    }
    const y = chart.priceToCoordinate(price)
    // 倒置价格轴后收益方向随轴一起翻转，不能只调换文字而留下旧的命中区。
    const at = (key: string) => ((key === 'tp') === (short === inverted) ? 'above' : 'below')
    if (ghosts.some((ghost) => ghost.at !== at(ghost.key)))
      line.applyOptions({ ghosts: ghosts.map((ghost) => ({ ...ghost, at: at(ghost.key) })) })
    if (y !== null && Number.isFinite(y))
      slots.push({
        id,
        y,
        column,
        above: ghosts.some((ghost) => ghost.always && at(ghost.key) === 'above') ? HANDLE_SPACE : 0,
        below: ghosts.some((ghost) => ghost.always && at(ghost.key) === 'below') ? HANDLE_SPACE : 0,
      })
  }
  for (const [id, { line, dragging, hold, spec }] of orders) {
    add(id, line, dragging || hold, columnOf(spec.tone, spec.align), (spec.entry?.side ?? spec.positionSide) === 'sell')
  }
  for (const [id, { line, dragging }] of ticket) {
    const short =
      ticketSide(
        line.options().price,
        ticket.get('takeProfit')?.line.options().price ?? null,
        ticket.get('stopLoss')?.line.options().price ?? null,
      ) === 'sell'
    add(`ticket:${id}`, line, dragging, 'right', short)
  }
  const shifts = spreadLabels(slots, LABEL_STEP, height)
  for (const [id, line] of labels) {
    const tagShift = shifts.get(id) ?? 0
    if (line.options().tagShift !== tagShift) line.applyOptions({ tagShift })
  }
  return { outside, range: outside ? fitLines(chart, range, height) : null }
}

// 缩放后上下各留一行，按坐标反算，倒置轴与对数轴同样适用。只在用户点定位时应用这个范围。
function fitLines(chart: Axis, range: PriceRange, height: number): PriceRange {
  const a = chart.priceToCoordinate(range.low)
  const b = chart.priceToCoordinate(range.high)
  if (a === null || b === null || height <= 2 * LABEL_STEP) return range
  const margin = (Math.abs(b - a) * LABEL_STEP) / (height - 2 * LABEL_STEP)
  const from = chart.coordinateToPrice(Math.min(a, b) - margin)
  const to = chart.coordinateToPrice(Math.max(a, b) + margin)
  if (from === null || to === null || !Number.isFinite(from) || !Number.isFinite(to)) return range
  return { low: Math.min(from, to), high: Math.max(from, to) }
}
