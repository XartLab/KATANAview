// SPDX-License-Identifier: MIT
// A code widget: a React table that calls the platform's `query` and follows the link group (the symbol of the group it sits in).
// It runs in a sandboxed iframe; it only sees what the host API gives it. Build with `katana-pack pack` (output: dist/widget.js).
import { connectHost, type WidgetConnection } from '@katana/widget-sdk/client'
import { useWidgetContext } from '@katana/widget-sdk/client/react'
import type { QueryTable } from '@katana/widget-sdk'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

// Any dataset whose rows have `symbol`, `name` and `last` works. `sim.movers` is provided by the "Simulated market" connection that
// `pnpm dev:all` offers (menu > Connections > Add), so a new widget shows rows with no external source; swap in your own dataset
// (or `cn.indices`, which needs the A-share connection).
const DATASET = 'sim.movers'

function Table({ connection }: { connection: WidgetConnection }) {
  const { symbol } = useWidgetContext(connection)
  const [table, setTable] = useState<QueryTable | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // The iframe document is white by default: paint it with the host's background token so the whole pane follows the theme.
    document.body.style.cssText = 'margin:0;background:var(--bg-300);color:var(--ink-100)'
  }, [])
  useEffect(() => {
    connection.host.query(DATASET, {}).then(setTable, (reason: unknown) => {
      // The host's error text is for developers (console); the person looking at the pane gets a sentence that says what to do.
      console.warn(reason)
      setFailed(true)
    })
  }, [connection])
  return (
    <div style={{ padding: 8 }}>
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
      {failed && (
        <p>
          No data: nothing provides the dataset <code>{DATASET}</code>. Add a connection that provides it (menu &gt;
          Connections &gt; Add; &quot;Simulated market&quot; provides <code>sim.movers</code>) and reload the page, or
          change <code>DATASET</code> in <code>widgets-src/widget.tsx</code> to one you have and run{' '}
          <code>katana-pack pack</code> again.
        </p>
      )}
    </div>
  )
}

void connectHost().then((connection) => {
  createRoot(document.getElementById('root')!).render(<Table connection={connection} />)
})
