// SPDX-License-Identifier: AGPL-3.0-only

// 图表的键盘读数模式（#474）：十字线按根步进的纯逻辑。键位与读出的结构是我们自己定的（TradingView、Highcharts 的公开文档里
// 都没读到图内逐根读数的键位，2026-10-23 核对）；这里只算「落在哪一根、图要不要跟着滚」，十字线和读出由 ChartBody 接。

export type ReadoutMove = 'prev' | 'next' | 'first' | 'last' | 'back10' | 'forward10'

/** 图可见的逻辑范围（引擎的 visibleLogicalRange：第 from 根到第 to 根，可以是小数）。 */
export type LogicalRange = { from: number; to: number }

export type ReadoutStep = {
  /** 十字线要去的那一根（在已载入的柱里的序号）。 */
  index: number
  /** 目标在可见范围外时，把图挪到的新范围；在里面或不知道范围时 null。 */
  scroll: LogicalRange | null
  /** 已经在头 / 尾，没有挪动。 */
  blocked: boolean
}

const OFFSETS: Partial<Record<ReadoutMove, number>> = { prev: -1, next: 1, back10: -10, forward10: 10 }

/** 开盘时间不晚于 time 的最后一根的序号（柱按时间升序）；time 比第一根还早时 0。柱在补历史时序号会变，所以光标按时间记。 */
export function indexAtOrBefore(times: readonly number[], time: number): number {
  let low = 0
  let high = times.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (times[middle] <= time) low = middle
    else high = middle - 1
  }
  return Math.max(0, low)
}

/** 进入读数模式时十字线放哪一根：最新一根；它不在可见范围里（图滚到了历史上）就取可见的最后一根。count 至少 1。 */
export function readoutStart(count: number, visible: LogicalRange | null): number {
  const last = count - 1
  return visible === null ? last : Math.min(last, Math.max(0, Math.floor(visible.to)))
}

/** 在第 current 根上按 move：落到哪一根；超出可见范围就把范围平移刚好够它露出来（到边缘时图跟着滚）。count 至少 1。 */
export function readoutStep(
  count: number,
  current: number,
  visible: LogicalRange | null,
  move: ReadoutMove,
): ReadoutStep {
  const last = count - 1
  const firstVisible = visible === null ? 0 : Math.max(0, Math.ceil(visible.from))
  const lastVisible = visible === null ? last : Math.min(last, Math.floor(visible.to))
  const wanted = move === 'first' ? firstVisible : move === 'last' ? last : current + (OFFSETS[move] ?? 0)
  const index = Math.min(last, Math.max(0, wanted))
  let shift = 0
  if (visible !== null) {
    if (index < firstVisible) shift = index - firstVisible
    else if (index > lastVisible) shift = index - lastVisible
  }
  return {
    index,
    scroll: shift === 0 || visible === null ? null : { from: visible.from + shift, to: visible.to + shift },
    blocked: index === current,
  }
}
