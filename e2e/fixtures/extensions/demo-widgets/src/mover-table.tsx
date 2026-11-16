// SPDX-License-Identifier: AGPL-3.0-only
import { useWidgetContext } from '@katana/widget-sdk/client/react'
import type { QueryTable } from '@katana/widget-sdk'
import { useEffect, useState } from 'react'
import type { WidgetConnection } from '@katana/widget-sdk/client'

// 夹具部件：一个 React 表格。数来自数据集 sim.movers（query）与平台函数 closes，跟着联动组的品种与周期换；颜色全用宿主推来的主题变量。

export function MoverTable({ connection }: { connection: WidgetConnection }) {
  const context = useWidgetContext(connection)
  const [movers, setMovers] = useState<QueryTable | null>(null)
  const [closes, setCloses] = useState<{ symbol: string; values: number[] } | null>(null)
  const [error, setError] = useState('')
  const { symbol, interval } = context

  useEffect(() => {
    connection.host.query('sim.movers', { count: 3 }).then(setMovers, (reason: unknown) => setError(String(reason)))
  }, [connection])

  useEffect(() => {
    if (!symbol) return
    connection.host.call('closes', { symbol, interval, count: 5 }).then(
      (values) => setCloses({ symbol, values }),
      (reason: unknown) => setError(String(reason)),
    )
  }, [connection, symbol, interval])

  return (
    <div style={{ background: 'var(--bg-300)', color: 'var(--ink-100)', padding: 8 }}>
      <h2 data-testid="symbol" style={{ margin: 0, fontSize: 13 }}>
        {symbol ?? '—'}
      </h2>
      <table data-testid="closes">
        <tbody>
          {closes?.symbol === symbol &&
            closes.values.map((value, index) => (
              <tr key={index}>
                <td>{index}</td>
                <td>{value.toFixed(2)}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <table data-testid="movers">
        <tbody>
          {movers?.rows.map((row) => {
            const item = row as { symbol: string; last: number }
            return (
              <tr key={item.symbol}>
                <td>{item.symbol}</td>
                <td>{item.last.toFixed(2)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p data-testid="error">{error}</p>
    </div>
  )
}
