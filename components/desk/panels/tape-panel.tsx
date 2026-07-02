'use client'

// Tape（逐笔成交 / Time & Sales）：累积维护成交流，禁止自建计时器。
import { useEffect, useRef, useState } from 'react'
import { useKdFeed, usePanelSymbol } from '@/lib/kd-feed/provider'
import { getMeta } from '@/lib/kd-feed/fixtures'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'
import type { TradePrint } from '@/lib/kd-feed/types'

function fmtTime(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

export function TapePanel({ params }: PanelComponentProps) {
  const symbol = usePanelSymbol(params.symbol as string | undefined)
  const { source } = useKdFeed()
  const meta = getMeta(symbol)
  const dp = meta.tick < 1 ? 2 : 1
  const [prints, setPrints] = useState<TradePrint[]>([])
  const seededRef = useRef(false)

  useEffect(() => {
    seededRef.current = false
    setPrints([])
    const unsub = source.subscribe({ channel: 'trades', symbol }, (msg) => {
      setPrints((prev) => {
        if (!seededRef.current) {
          seededRef.current = true
          return msg.prints.slice(0, 60)
        }
        return [...msg.prints, ...prev].slice(0, 60)
      })
    })
    return unsub
  }, [source, symbol])

  return (
    <div className="dk-body dk-scroll tape">
      <table className="dk-table tape-table">
        <thead>
          <tr>
            <th>时间</th>
            <th className="num">价格</th>
            <th className="num">数量</th>
            <th>方向</th>
          </tr>
        </thead>
        <tbody>
          {prints.map((p) => (
            <tr key={p.id} className={p.aggressive ? 'is-aggressive' : undefined}>
              <td className="mono dim">{fmtTime(p.ts)}</td>
              <td className={`num mono ${p.side === 'buy' ? 'value-up' : 'value-down'}`}>
                {p.price.toFixed(dp)}
              </td>
              <td className="num mono">{p.size}</td>
              <td className={p.side === 'buy' ? 'value-up' : 'value-down'}>
                {p.side === 'buy' ? '买' : '卖'}
                {p.aggressive ? ' ▲' : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
