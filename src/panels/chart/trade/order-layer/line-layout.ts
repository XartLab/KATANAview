// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, PriceLine, PriceRange } from '@katanaview/chart'
import { columnOf, LABEL_STEP, spreadLabels, type LabelSlot } from './label-spread'
import type { TicketLines } from './order-layer-contract'
import { ticketSide } from './ticket-drag'
import type { TradeLineEntry } from './trade-lines'

type Axis = Pick<ChartApi, 'visiblePriceRange' | 'priceToCoordinate' | 'coordinateToPrice'> &
  Partial<Pick<ChartApi, 'mainSeries' | 'visibleLogicalRange' | 'logicalToCoordinate'>>

// 图表包 primitives/order-pill.ts 的 PILL.ghostHeight + ghostGap（2026-12-22）。
const HANDLE_SPACE = 15 + 3
/** 同列至少这么多条线靠在一起时，把常驻 TP / SL 虚线小块收起为悬停显现，避免多单叠成高塔压住 K 线。 */
const CROWD_CLUSTER_SIZE = 3
/** 右侧标签列与价格轴的默认留白（与 order-pill.ts 的 rightGap 一致）。 */
const RIGHT_GAP = 44
/** 横向寻找无 K 线遮挡列时的步长（CSS 像素）。 */
const OFFSET_STEP = 16
const BAR_COLUMN_WIDTH = 236
const PILL_COLUMN_WIDTH = 168

type Candidate = {
  id: string
  line: PriceLine
  y: number
  column: LabelSlot['column']
  hasAbove: boolean
  hasBelow: boolean
  entry?: TradeLineEntry
  isBar: boolean
}

/**
 * 同一列中相互邻近的标签分组：按真实纵坐标排序，相邻两条的距离小于展开所需高度就归入同一簇。
 * 簇内达到 CROWD_CLUSTER_SIZE 条时，常驻 TP / SL 把手收起为悬停才露，显著压低叠放高度。
 */
function crowdedIds(items: readonly Candidate[]): Set<string> {
  const crowded = new Set<string>()
  for (const column of ['left', 'right'] as const) {
    const ordered = items.filter((item) => item.column === column).sort((a, b) => a.y - b.y)
    let cluster: Candidate[] = []
    const flush = () => {
      if (cluster.length >= CROWD_CLUSTER_SIZE) for (const member of cluster) crowded.add(member.id)
      cluster = []
    }
    for (const item of ordered) {
      if (cluster.length === 0) {
        cluster.push(item)
        continue
      }
      const prev = cluster[cluster.length - 1]
      const span = LABEL_STEP + (prev.hasBelow ? HANDLE_SPACE : 0) + (item.hasAbove ? HANDLE_SPACE : 0)
      if (item.y - prev.y < span) cluster.push(item)
      else {
        flush()
        cluster.push(item)
      }
    }
    flush()
  }
  return crowded
}

/**
 * 计算右侧交易标签列避开可见 K 线所需的额外向左偏移（CSS 像素）：
 * 默认贴着价格轴（offset = 0）若没有压住 K 线就不动；压住 K 线时在同一水平线上寻找与 K 线重叠最小、且最靠近价格轴的整列位置。
 */
export function candleClearOffset(
  chart: Axis,
  rightItems: readonly Candidate[],
  shifts: ReadonlyMap<string, number>,
  minOffset = 0,
): number {
  if (rightItems.length === 0 || !chart.mainSeries || !chart.visibleLogicalRange || !chart.logicalToCoordinate)
    return minOffset
  const logical = chart.visibleLogicalRange()
  if (!logical || !(logical.to > logical.from)) return minOffset
  const paneWidth = chart.logicalToCoordinate(logical.to)
  if (!Number.isFinite(paneWidth) || paneWidth <= 280) return 0
  const bars = chart.mainSeries().bars()
  if (bars.length === 0) return minOffset

  const labelBands = rightItems.map((item) => {
    const center = item.y + (shifts.get(item.id) ?? 0)
    return { top: center - 11, bottom: center + 11 }
  })
  const colWidth = rightItems.some((item) => item.isBar) ? BAR_COLUMN_WIDTH : PILL_COLUMN_WIDTH
  const maxOffset = Math.max(0, Math.floor(paneWidth - RIGHT_GAP - colWidth - 16))
  const startOffset = Math.min(minOffset, maxOffset)
  if (maxOffset < OFFSET_STEP) return startOffset

  const from = Math.max(0, Math.floor(logical.from))
  const to = Math.min(bars.length - 1, Math.ceil(logical.to))
  if (to < from) return 0
  const spacing = paneWidth / (logical.to - logical.from)
  const halfBar = Math.max(2, spacing * 0.45)

  type CandleBox = { left: number; right: number; top: number; bottom: number; weight: number }
  const candles: CandleBox[] = []
  const span = Math.max(1, to - from)
  for (let i = from; i <= to; i++) {
    const bar = bars[i]
    const cx = chart.logicalToCoordinate(i)
    const yHigh = chart.priceToCoordinate(bar.high)
    const yLow = chart.priceToCoordinate(bar.low)
    if (yHigh === null || yLow === null || !Number.isFinite(cx) || !Number.isFinite(yHigh) || !Number.isFinite(yLow))
      continue
    const top = Math.min(yHigh, yLow)
    const bottom = Math.max(yHigh, yLow)
    if (!labelBands.some((band) => bottom >= band.top - 4 && top <= band.bottom + 4)) continue
    candles.push({
      left: cx - halfBar,
      right: cx + halfBar,
      top,
      bottom,
      // 越靠近右侧最新 K 线权重越高，优先让开最新价格走势。
      weight: 1 + (i - from) / span,
    })
  }
  if (candles.length === 0) return startOffset

  const score = (offset: number) => {
    const right = paneWidth - RIGHT_GAP - offset
    const left = right - colWidth
    let total = 0
    for (const band of labelBands) {
      // 避开左上角图例区
      if (left < 320 && band.top < 72) total += 400
      for (const candle of candles) {
        if (candle.right < left - 6 || candle.left > right + 6) continue
        if (candle.bottom < band.top - 4 || candle.top > band.bottom + 4) continue
        const ox = Math.min(right + 6, candle.right) - Math.max(left - 6, candle.left)
        const oy = Math.min(band.bottom + 4, candle.bottom) - Math.max(band.top - 4, candle.top)
        if (ox > 0 && oy > 0) total += ox * oy * candle.weight
      }
    }
    return total
  }

  const baseScore = score(startOffset)
  if (baseScore === 0) return startOffset

  let bestOffset = startOffset
  let bestScore = baseScore
  for (let offset = startOffset + OFFSET_STEP; offset <= maxOffset; offset += OFFSET_STEP) {
    const candidateScore = score(offset)
    if (candidateScore === 0) return offset
    if (candidateScore < bestScore * 0.92) {
      bestScore = candidateScore
      bestOffset = offset
    }
  }
  return bestOffset
}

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
  const candidates: Candidate[] = []
  const labels = new Map<string, PriceLine>()
  const range = { ...visible }
  let outside = 0
  const inverted = top !== null && bottom !== null && top > bottom
  const add = (
    id: string,
    line: PriceLine,
    moving: boolean,
    column: LabelSlot['column'],
    short = false,
    entry?: TradeLineEntry,
  ) => {
    labels.set(id, line)
    if (moving) return
    const { price, ghosts, tagStyle } = line.options()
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
    if (y !== null && Number.isFinite(y)) {
      const hasAbove = ghosts.some((ghost) => at(ghost.key) === 'above')
      const hasBelow = ghosts.some((ghost) => at(ghost.key) === 'below')
      candidates.push({ id, line, y, column, hasAbove, hasBelow, entry, isBar: tagStyle === 'bar' })
    }
  }
  for (const [id, entry] of orders) {
    const { line, dragging, hold, spec } = entry
    add(
      id,
      line,
      dragging || hold,
      columnOf(spec.tone, spec.align),
      (spec.entry?.side ?? spec.positionSide) === 'sell',
      entry,
    )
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

  const crowded = crowdedIds(candidates)
  const slots: LabelSlot[] = candidates.map((item) => {
    const isCrowded = crowded.has(item.id)
    const { ghosts } = item.line.options()
    if (ghosts.length > 0) {
      const wantAlways = !isCrowded
      if (ghosts.some((ghost) => Boolean(ghost.always) !== wantAlways))
        item.line.applyOptions({ ghosts: ghosts.map((ghost) => ({ ...ghost, always: wantAlways })) })
    }
    return {
      id: item.id,
      y: item.y,
      column: item.column,
      above: !isCrowded && item.hasAbove ? HANDLE_SPACE : 0,
      below: !isCrowded && item.hasBelow ? HANDLE_SPACE : 0,
    }
  })

  const shifts = spreadLabels(slots, LABEL_STEP, height)
  const rightItems = candidates.filter((item) => item.column === 'right')
  // 挤成簇时留出 20px 给轴边伸进图里的买一/卖一/提醒标题段，避免压住持仓 ✕ 或委托连接点。
  const minOffset = rightItems.some((item) => crowded.has(item.id)) ? 20 : 0
  const autoOffset = candleClearOffset(chart, rightItems, shifts, minOffset)

  for (const item of rightItems) {
    const manual = item.entry?.spec.look?.offset ?? 0
    if (manual !== 0) continue
    if (item.entry) item.entry.autoOffset = autoOffset
    if (item.line.options().tagOffset !== autoOffset) item.line.applyOptions({ tagOffset: autoOffset })
  }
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
