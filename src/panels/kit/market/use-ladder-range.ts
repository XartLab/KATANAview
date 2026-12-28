// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { usePanelHost } from '../host'
import type { PanelContext } from '../types'

type Range = { low: number; high: number }

// 盘口每一行都必须能落在真实 tick 上，按可容纳的整行数取最近的整档。
export function ladderWindow(range: Range | null, tick: number, rows: number) {
  if (!range || !(tick > 0) || rows < 1 || !(range.high > range.low)) return null
  const step = Math.max(1, Math.round((range.high - range.low) / rows / tick))
  const unit = tick * step
  const top = Math.round((range.high + range.low) / 2 / unit + (rows - 1) / 2)
  return Number.isSafeInteger(top * step) ? { top, step, unit } : null
}

export function useLadderRange(ctx: PanelContext, enabled = true) {
  const { link } = usePanelHost()
  const { id, group, symbol } = ctx.instance
  const key = enabled && ctx.settings.linkPriceAxis === true && group && symbol ? group + ':' + symbol : null
  const [received, set] = useState<(Range & { key: string }) | null>(null)
  useEffect(() => {
    if (!key || !symbol) return
    const off = link.subscribe(id, (m) => {
      if (m.type === 'priceRangeEnd' && m.group === group && m.symbol === symbol) {
        set(null)
        link.publish(id, { type: 'priceRangeAsk', symbol })
      }
      if (m.type === 'priceRange' && m.symbol === symbol && m.high > m.low) set({ key, low: m.low, high: m.high })
    })
    link.publish(id, { type: 'priceRangeAsk', symbol })
    return off
  }, [link, id, key, symbol, group])
  if (received && received.key !== key) set(null)
  const range = received?.key === key ? received : null
  const pan = (delta: number) => {
    if (!range || !key || !symbol) return
    const next = { low: range.low + delta, high: range.high + delta }
    set({ key, ...next })
    link.publish(id, { type: 'priceRange', symbol, ...next })
  }
  const center = (price: number | null | undefined) => {
    if (range && price != null && Number.isFinite(price)) pan(price - (range.low + range.high) / 2)
  }
  return { range, pan, center }
}
