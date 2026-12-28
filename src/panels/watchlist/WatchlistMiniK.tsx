// SPDX-License-Identifier: AGPL-3.0-only
import { MiniKCardGrid } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useState, type RefObject } from 'react'
import type { cardCandles } from '../../analysis/rps-card'
import { watchMiniK } from './watch-mini-k'
import type { DataSource } from '../../connections/sources/sources'

type Stock = { code: string; name: string; source: DataSource | null; preparing: boolean; precision: number | null }
type Candles = ReturnType<typeof cardCandles>

// 一张卡只在可见时订阅日线。排序或收到实时价格不重开订阅。
// KatanaUI 0.8.0 的 cn/mini-k-card-grid.tsx 用 data-code 标出每张卡（2026-12-22 读取）。
export function WatchlistMiniK({
  stocks,
  active,
  onSelect,
  frame,
}: {
  stocks: Stock[]
  active: string | null
  onSelect: (symbol: string) => void
  frame: RefObject<HTMLDivElement | null>
}) {
  const { t } = useLingui()
  const [loaded, setLoaded] = useState<Map<string, Candles>>(new Map())
  const identity = ({ code, source, preparing }: Stock) => JSON.stringify([code, source?.id, preparing])
  const key = JSON.stringify(stocks.map(identity).sort())
  const current = useEffectEvent(() => new Map(stocks.map((stock) => [stock.code, stock])))
  useEffect(() => {
    let disposed = false
    const watching = new Map<Element, () => void>()
    const symbols = current()
    const observer = new IntersectionObserver((entries) => {
      if (disposed) return
      for (const entry of entries) {
        const target = entry.target
        if (!entry.isIntersecting) {
          watching.get(target)?.()
          watching.delete(target)
          continue
        }
        const stock = symbols.get(target.getAttribute('data-code') ?? '')
        if (!stock?.source || watching.has(target)) continue
        const id = identity(stock)
        watching.set(
          target,
          watchMiniK(stock.source, stock.code, (candles) => {
            setLoaded((previous) => new Map(previous).set(id, candles))
          }),
        )
      }
    })
    frame.current?.querySelectorAll('[data-slot="mini-k-card"]').forEach((card) => observer.observe(card))
    return () => {
      disposed = true
      for (const stop of watching.values()) stop()
      observer.disconnect()
    }
  }, [frame, key])

  return (
    <div ref={frame}>
      <MiniKCardGrid
        movingAverages
        digits={stocks.reduce<number | undefined>(
          (digits, stock) => (stock.precision === null ? digits : Math.max(digits ?? 0, stock.precision)),
          undefined,
        )}
        activeCode={active}
        items={stocks.map((stock) => ({
          code: stock.code,
          name: stock.name,
          candles: stock.source ? (loaded.get(identity(stock)) ?? []) : [],
        }))}
        onSelect={({ code }) => onSelect(code)}
        labels={{
          region: t`迷你 K 线`,
          card: (name, code, change, price, emptyText) =>
            [name, code, emptyText, price, change].filter(Boolean).join(' '),
          chart: (count) => t`最近 ${count} 根日 K`,
          noCandles: t`暂无日 K`,
          empty: t`没有可显示的品种`,
          unavailable: '—',
        }}
      />
    </div>
  )
}
