// SPDX-License-Identifier: MIT
// A code widget: a React table that calls the platform's `query` and follows the link group (the symbol of the group it sits in).
// It runs in a sandboxed iframe; it only sees what the host API gives it. Build with `katana-pack pack` (output: dist/widget.js).
import { connectHost, type WidgetConnection } from '@katana/widget-sdk/client'
import { useWidgetContext } from '@katana/widget-sdk/client/react'
import type { QueryTable } from '@katana/widget-sdk'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function Table({ connection }: { connection: WidgetConnection }) {
  const { symbol } = useWidgetContext(connection)
  const [table, setTable] = useState<QueryTable | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    connection.host.query('cn.indices', {}).then(setTable, (reason: unknown) => setError(String(reason)))
  }, [connection])
  return (
    <div style={{ background: 'var(--bg-300)', color: 'var(--ink-100)', padding: 8 }}>
      <h2 style={{ margin: 0, fontSize: 13 }}>{symbol ?? '—'}</h2>
      <table>
        <tbody>
          {table?.rows.map((row) => {
            const item = row as { symbol: string; name: string; last: number }
            return (
              <tr key={item.symbol} style={item.symbol === symbol ? { fontWeight: 600 } : undefined}>
                <td>{item.name}</td>
                <td>{item.last}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p>{error}</p>
    </div>
  )
}

void connectHost().then((connection) => {
  createRoot(document.getElementById('root')!).render(<Table connection={connection} />)
})
