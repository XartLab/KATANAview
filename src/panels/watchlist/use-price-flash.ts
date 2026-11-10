// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { priceMoves, type WatchRow } from '../kit/watchlist-model'

export type Flash = { up: boolean; seq: number }

const pricesOf = (rows: readonly WatchRow[]): ReadonlyMap<string, number> =>
  new Map(rows.flatMap((row) => (row.data ? [[row.ref, row.data.last] as const] : [])))
const samePrices = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) =>
  a.size === b.size && [...a].every(([ref, last]) => b.get(ref) === last)

/**
 * 价格变了的行记一次闪烁（seq 换了，动画从头再来），闪完由 done 去掉，免得这一行重新挂上时又闪一次。
 * 只跟上一次显示出来、有价格的比：被筛掉、断开过的行回来时算第一次见到，不闪。
 * 跟上一次比是由 props 推导的状态，照 React 文档在渲染时调整（不走 effect，闪烁跟新价同一帧出来）。
 */
export function usePriceFlash(rows: readonly WatchRow[]): {
  flashes: ReadonlyMap<string, Flash>
  done: (ref: string) => void
} {
  const [seen, setSeen] = useState<{ prices: ReadonlyMap<string, number>; flashes: ReadonlyMap<string, Flash> }>(
    () => ({ prices: pricesOf(rows), flashes: new Map() }),
  )
  const prices = pricesOf(rows)
  let current = seen
  if (!samePrices(prices, seen.prices)) {
    const moves = priceMoves(seen.prices, rows)
    const flashes = new Map(seen.flashes)
    for (const [ref, up] of moves) flashes.set(ref, { up, seq: (seen.flashes.get(ref)?.seq ?? 0) + 1 })
    current = { prices, flashes: moves.size ? flashes : seen.flashes }
    setSeen(current)
  }
  const done = (ref: string) =>
    setSeen((state) => {
      if (!state.flashes.has(ref)) return state
      const flashes = new Map(state.flashes)
      flashes.delete(ref)
      return { ...state, flashes }
    })
  return { flashes: current.flashes, done }
}
