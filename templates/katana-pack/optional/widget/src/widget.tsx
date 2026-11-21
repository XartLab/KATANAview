// SPDX-License-Identifier: MIT
// A code widget built with @katana-ui/react: a table of instruments (KatanaUI DataGrid) where clicking a row switches the link group
// to that instrument, and a mini candlestick chart of the group's current instrument drawn from the platform's `bars`.
// It runs in a sandboxed iframe and only sees what the host API gives it. Build with `katana-pack pack` (output: dist/widget.js).
//
// Look and feel: the CSS import below brings KatanaUI's tokens, styles and fonts into the iframe (as one script, nothing is fetched);
// the host pushes the active theme, so the widget follows Console / Graphite and the up/down colour setting. Colours in your own
// markup should be token variables (`var(--pnl-up)`, `var(--ink-300)`), never literal values.
import '@katana/widget-sdk/client/katana-ui.css'
import { connectHost, type WidgetConnection } from '@katana/widget-sdk/client'
import { useWidgetContext } from '@katana/widget-sdk/client/react'
import type { Bar, DatasetRow } from '@katana/widget-sdk'
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

// Any dataset with these four columns works; the default is the standard A-share index table. Change it with the widget's `dataset`
// parameter (Settings > Widget parameters) without rebuilding.
type Row = Pick<DatasetRow<'cn.indices'>, 'symbol' | 'name' | 'last' | 'changePercent'>
const DEFAULT_DATASET = 'cn.indices'
const BAR_COUNT = 48

const COLUMNS: readonly GridColumn<Row>[] = [
  { id: 'symbol', type: 'text', value: (row) => row.symbol ?? '' },
  { id: 'name', type: 'text', value: (row) => row.name ?? '' },
  { id: 'last', type: 'price', value: (row) => row.last },
  { id: 'changePercent', type: 'change', value: (row) => row.changePercent, format: { digits: 2, suffix: '%' } },
]
const LAYOUT: readonly GridColumnLayout[] = [
  { id: 'symbol', label: 'Symbol', width: 120, visible: true },
  { id: 'name', label: 'Name', width: 120, visible: true },
  { id: 'last', label: 'Last', width: 90, visible: true },
  { id: 'changePercent', label: 'Change', width: 80, visible: true },
]

/** Candlesticks: wick high-low, body open-close; up and down colours are the host's tokens so the up/down setting applies. */
function MiniCandles({ bars }: { bars: readonly Bar[] }) {
  if (bars.length === 0) return <div style={{ color: 'var(--ink-400)' }}>—</div>
  const width = 400
  const height = 80
  const high = Math.max(...bars.map((bar) => bar.high))
  const low = Math.min(...bars.map((bar) => bar.low))
  const y = (value: number) => 2 + ((high - value) / (high - low || 1)) * (height - 4)
  const step = width / bars.length
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      width="100%"
      height={height}
      role="img"
      aria-label="Mini candlestick chart"
    >
      {bars.map((bar, index) => {
        const colour = bar.close >= bar.open ? 'var(--pnl-up)' : 'var(--pnl-down)'
        const x = index * step + step / 2
        return (
          <g key={bar.time} stroke={colour} fill={colour}>
            <line x1={x} x2={x} y1={y(bar.high)} y2={y(bar.low)} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <rect
              x={x - step * 0.3}
              width={step * 0.6}
              y={Math.min(y(bar.open), y(bar.close))}
              height={Math.max(1, Math.abs(y(bar.open) - y(bar.close)))}
              stroke="none"
            />
          </g>
        )
      })}
    </svg>
  )
}

function Widget({ connection }: { connection: WidgetConnection }) {
  const { symbol, interval, params } = useWidgetContext(connection)
  const dataset = typeof params.dataset === 'string' ? params.dataset : DEFAULT_DATASET
  const [rows, setRows] = useState<readonly Row[]>([])
  const [bars, setBars] = useState<readonly Bar[]>([])
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let current = true
    // A dataset id from a parameter is a plain string, so this is the untyped overload; rows are checked by shape when drawn.
    connection.host.query(dataset, {}).then(
      (table) => current && setRows(table.rows as unknown as Row[]),
      (reason: unknown) => current && setNotice(String(reason)),
    )
    return () => {
      current = false
    }
  }, [connection, dataset])

  useEffect(() => {
    if (!symbol) return
    let current = true
    connection.host.call('bars', { symbol, interval, count: BAR_COUNT }).then(
      (next) => current && setBars(next),
      (reason: unknown) => current && setNotice(String(reason)),
    )
    return () => {
      current = false
    }
  }, [connection, symbol, interval])

  const open = async (row: Row) => {
    if (!row.symbol) return
    const result = await connection.host.setLinkedSymbol(row.symbol)
    // Not in a link group (or the host refused): nothing changed; say why instead of failing silently.
    setNotice(result.ok ? '' : result.reason)
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        background: 'var(--bg-300)',
        color: 'var(--ink-100)',
      }}
    >
      <div style={{ flex: 1, minHeight: 0 }}>
        <DataGrid
          columns={COLUMNS}
          layout={LAYOUT}
          rows={rows}
          rowId={(row) => row.symbol ?? ''}
          label="Instruments"
          onOpen={(row) => void open(row)}
          isOpened={(row) => row.symbol === symbol}
        />
      </div>
      <div style={{ flex: 'none', padding: '4px 8px', font: 'var(--text-caption)', color: 'var(--ink-300)' }}>
        {symbol ?? '—'}
        {notice ? ` · ${notice}` : ''}
      </div>
      <div style={{ flex: 'none', padding: '0 8px 8px' }}>
        <MiniCandles bars={bars} />
      </div>
    </div>
  )
}

void connectHost().then((connection) => {
  createRoot(document.getElementById('root')!).render(<Widget connection={connection} />)
})
