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

export type RangeBand = ChartPrimitive & { set(range: { from: number; to: number } | null): void }

/**
 * 框出一段的可画层：画在 K 线下面（bottom），从头一根的左边到末一根的右边。colors 每次画的时候读（跟主题走）：
 * 底色是「选中」的语义底色，竖线是琥珀信号色，都不自己定透明度。依据：token `--k-selectable-background-selected`（各主题已带透明度，
 * 浅色主题是黑色叠加、深色是白色叠加，叠在 K 线下面不盖字）与 `--signal-amber`（同「板块盘中轮动」点名的板块）。
 */
export function rangeBand(colors: () => { fill: string; edge: string }): RangeBand {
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
      const { fill, edge: line } = colors()
      ctx.save()
      ctx.fillStyle = fill
      ctx.fillRect(left, 0, Math.max(edge, right - left), tall)
      ctx.fillStyle = line
      ctx.fillRect(left, 0, edge, tall)
      ctx.fillRect(right - edge, 0, edge, tall)
      ctx.restore()
    },
  }
}
