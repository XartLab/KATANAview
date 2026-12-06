// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, ChartPrimitive, PrimitiveHost } from '@katanaview/chart'
import { useSyncExternalStore } from 'react'

// 图上框出的一段（#2729）：不带交易的 showRange（「历史牛股」点一行、Agent 的 panelAction）在 from 到 to 之间铺一层淡色、两边各一条竖线，
// 让人一眼看到要看的是哪几根（带交易的 showRange 由 TradeOverlay 画那一笔的矩形，见 focused-trip.ts，两者不同时有）。
// 按图记（一张图一段），视图状态不存档。清掉：下一次 showRange 覆盖、图上按 Esc（ChartBody）、图换到别的品种（只在品种对得上时画）。

export type FocusedRange = { symbol: string; from: number; to: number }
const focused = new Map<string, FocusedRange>()
const listeners = new Set<() => void>()

/** 设定（或 null 清掉）这张图框出的一段；没变不通知。 */
export function setFocusedRange(id: string, next: FocusedRange | null) {
  const old = focused.get(id)
  if (old?.symbol === next?.symbol && old?.from === next?.from && old?.to === next?.to) return
  if (next === null) focused.delete(id)
  else focused.set(id, next)
  for (const listener of listeners) listener()
}

/** 清掉；原来有框的是 true（Esc 据此知道这一下按键用掉了）。 */
export function clearFocusedRange(id: string): boolean {
  const had = focused.has(id)
  setFocusedRange(id, null)
  return had
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const useFocusedRange = (id: string): FocusedRange | null =>
  useSyncExternalStore(subscribe, () => focused.get(id) ?? null)

/** 开盘时间落在 [from, to] 里的头一根与末一根的序号；一根都没有是 null。 */
export function barsWithin(bars: readonly Bar[], from: number, to: number): { first: number; last: number } | null {
  let low = 0
  let high = bars.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (bars[mid].time < from) low = mid + 1
    else high = mid
  }
  const first = low
  let last = first - 1
  for (let at = first; at < bars.length && bars[at].time <= to; at++) last = at
  return last >= first ? { first, last } : null
}

/** 铺底的透明度与竖线的透明度：底色要淡到不盖住 K 线（画在 K 线下面），竖线要看得出边。依据：待定（起始值，按截图挑的，没实测）。 */
const FILL_ALPHA = 0.12
const EDGE_ALPHA = 0.55

export type RangeBand = ChartPrimitive & { set(range: { from: number; to: number } | null): void }

/** 框出一段的可画层：画在 K 线下面（bottom），从头一根的左边到末一根的右边。color 每次画的时候读（跟主题走）。 */
export function rangeBand(color: () => string): RangeBand {
  let host: PrimitiveHost | null = null
  let range: { from: number; to: number } | null = null
  return {
    layer: 'bottom',
    attached: (next) => {
      host = next
    },
    detached: () => {
      host = null
    },
    set(next) {
      range = next
      host?.requestUpdate()
    },
    draw({ ctx, dpr, bars, height, column, barSpacing }) {
      if (!range) return
      const within = barsWithin(bars, range.from, range.to)
      if (!within) return
      const half = (barSpacing * dpr) / 2
      const left = Math.round(column(within.first) - half)
      const right = Math.round(column(within.last) + half)
      const tall = Math.ceil(height * dpr)
      const edge = Math.max(1, Math.round(dpr))
      ctx.save()
      ctx.fillStyle = color()
      ctx.globalAlpha = FILL_ALPHA
      ctx.fillRect(left, 0, Math.max(edge, right - left), tall)
      ctx.globalAlpha = EDGE_ALPHA
      ctx.fillRect(left, 0, edge, tall)
      ctx.fillRect(right - edge, 0, edge, tall)
      ctx.restore()
    },
  }
}
