// SPDX-License-Identifier: AGPL-3.0-only
import type { MineCell } from '../kit/market/dom-model'
import { askBucket, bidBucket } from '../kit/toolbar/grouping'

// 盘口上的点价下单（#1700，照 ATAS Smart DOM 的 Trading from DOM）：纯函数。
// 画图 Worker 里只认「价位序号」与我们自己的挂单标记（DomOrderMark）、把点击翻成动作（DomAction）发回主线程；
// 点哪一格下什么单、改价撤单怎么发，在主线程的 use-panel-trading.ts 里决定（Worker 不碰账户与网关）。

/** 我们自己挂在这个品种上的一张委托在盘口梯上的样子；ticks 是价位（最小变动价位的整数倍），止损单按触发价。 */
export type DomOrderMark = {
  id: string
  side: 'buy' | 'sell'
  stop: boolean
  leg?: 'stopLoss' | 'takeProfit'
  ticks: number
  /** 还没成交的数量（基础币）。 */
  qty: number
}

/**
 * 委托按合并后的档位归行：买单往下归（落在买方一侧）、卖单往上归，跟盘口深度的合并方向一致，
 * 所以合并档位时一张买单显示在它实际所在价的那一档，不会跑到更高的档上去。
 */
export function mineByIndex(marks: readonly DomOrderMark[], step: number): Map<number, MineCell> {
  const out = new Map<number, MineCell>()
  for (const mark of marks) {
    const index = (mark.side === 'buy' ? bidBucket : askBucket)(mark.ticks, step)
    const cell = out.get(index) ?? { buy: 0, sell: 0, stop: false, ids: [] }
    cell[mark.side] += mark.qty
    cell.stop ||= mark.stop
    cell.ids.push(mark.id)
    out.set(index, cell)
  }
  return out
}

/** 一格里的「撤单」叉占的宽（CSS 像素）：我们的挂单列最右边这一截。 */
export const CANCEL_ZONE = 18

// 点价允许 3 个 CSS 像素的手抖，越界后折返也算拖动。
export const moved = (start: { x: number; y: number }, end: { x: number; y: number }) =>
  Math.hypot(end.x - start.x, end.y - start.y) > 3
/** Worker 重发整份状态，主线程按序号只消费一次。 */
export type DomAction = { seq: number; account?: string } & (
  | {
      type: 'place'
      /** 点的价位（最小变动价位的整数倍）。 */
      ticks: number
      column: string
      requireValidStop?: boolean
      chosen?: { side: DomTradeSide; kind: DomOrderKind }
      /** 点的那一刻最优买价、卖价所在的价位；那一侧没挂单是 null。 */
      bidTicks: number | null
      askTicks: number | null
    }
  | { type: 'cancel'; ids: string[] }
  | { type: 'move'; ids: string[]; ticks: number }
)

export type DomTradeSide = 'buy' | 'sell'
export type DomOrderKind = 'limit' | 'stop'

/**
 * 点一格下什么单（ATAS 默认，票里写死）：买单列点 = 买、卖单列点 = 卖；别的列看点的价在市价哪一边：
 * 卖价及以上 = 卖、买价及以下 = 买、夹在买卖价之间（价差内）按离哪边近算（正中间算买）。
 * 方向定了再看会不会立刻成交：买在卖价以下、卖在买价以上是限价单挂着；
 * 买在卖价及以上、卖在买价及以下是「市价另一侧」，下止损单（买止损在上、卖止损在下）。
 * 盘口还没有买价或卖价（没数据）返回 null。
 */
export function clickOrder(input: {
  column: string
  ticks: number
  bidTicks: number | null
  askTicks: number | null
}): { side: DomTradeSide; kind: DomOrderKind } | null {
  const { column, ticks, bidTicks: bid, askTicks: ask } = input
  if (bid === null || ask === null) return null
  const side: DomTradeSide =
    column === 'bids'
      ? 'buy'
      : column === 'asks'
        ? 'sell'
        : ticks >= ask
          ? 'sell'
          : ticks <= bid
            ? 'buy'
            : ticks - bid <= ask - ticks
              ? 'buy'
              : 'sell'
  const kind: DomOrderKind = side === 'buy' ? (ticks < ask ? 'limit' : 'stop') : ticks > bid ? 'limit' : 'stop'
  return { side, kind }
}

/** 指定下止损时点一格的方向：买单列、卖单列照列；别的列取挂得上的那一侧，市价上方是买止损、下方是卖止损。 */
export function clickStop(input: Parameters<typeof clickOrder>[0]): { side: DomTradeSide; kind: 'stop' } | null {
  const chosen = clickOrder(input)
  if (!chosen) return null
  const byColumn = input.column === 'bids' || input.column === 'asks'
  const side = byColumn ? chosen.side : chosen.side === 'buy' ? 'sell' : 'buy'
  return { side, kind: 'stop' }
}
