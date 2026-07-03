'use client'

import { useMemo, useState } from 'react'
import { fmtPct, fmtPrice, mulberry32, type Quote } from '@/lib/market-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

type FilterKey = 'all' | 'gainers' | 'losers' | 'oversold' | 'overbought'

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'gainers', label: '上涨' },
  { key: 'losers', label: '下跌' },
  { key: 'oversold', label: '超卖' },
  { key: 'overbought', label: '超买' },
]

function metricsFor(q: Quote) {
  const r = mulberry32(
    q.symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 7),
  )
  const pe = +(12 + r() * 40).toFixed(1)
  const pct = ((q.price - q.prevClose) / q.prevClose) * 100
  const rsi = Math.min(92, Math.max(8, Math.round(50 + pct * 6 + (r() - 0.5) * 18)))
  const mktCap = +(q.price * (80 + r() * 900)).toFixed(0)
  let signal: '买入' | '卖出' | '持有'
  if (rsi < 32 && pct > -3) signal = '买入'
  else if (rsi > 70) signal = '卖出'
  else signal = '持有'
  return { pe, rsi, pct, mktCap, signal }
}

export function ScreenerPanel({
  quotes,
  onSelect,
  onClose,
}: {
  quotes: Quote[]
  onSelect: (s: string) => void
  onClose?: () => void
}) {
  const [filter, setFilter] = useState<FilterKey>('all')

  const rows = useMemo(() => {
    return quotes
      .map((q) => ({ q, m: metricsFor(q) }))
      .filter(({ m }) => {
        if (filter === 'gainers') return m.pct > 0
        if (filter === 'losers') return m.pct < 0
        if (filter === 'oversold') return m.rsi < 35
        if (filter === 'overbought') return m.rsi > 68
        return true
      })
      .sort((a, b) => b.m.pct - a.m.pct)
  }, [quotes, filter])

  return (
    <PanelShell
      icon="filter_alt"
      title="筛选器 SCR"
      hint={`${rows.length} / ${quotes.length}`}
      onClose={onClose}
      bodyClassName="screener-body"
    >
      <div className="screener-filters no-drag">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${filter === f.key ? 'chip-active' : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="screener-scroll">
        <table className="data-table">
          <thead>
            <tr className="md-typescale-label-medium">
              <th scope="col">代码</th>
              <th scope="col" className="num">现价</th>
              <th scope="col" className="num">涨跌%</th>
              <th scope="col" className="num">市盈率</th>
              <th scope="col" className="num">RSI</th>
              <th scope="col" className="num">信号</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ q, m }) => (
              <tr key={q.symbol} onClick={() => onSelect(q.symbol)} tabIndex={0}>
                <td>
                  <span className="cell-symbol md-typescale-label-large">{q.symbol}</span>
                </td>
                <td className="num md-typescale-body-medium">{fmtPrice(q.price)}</td>
                <td className={`num md-typescale-body-medium ${m.pct >= 0 ? 'value-up' : 'value-down'}`}>
                  {fmtPct(m.pct)}
                </td>
                <td className="num md-typescale-body-small">{m.pe}</td>
                <td className="num md-typescale-body-small">
                  <span className={m.rsi < 35 ? 'value-up' : m.rsi > 68 ? 'value-down' : ''}>
                    {m.rsi}
                  </span>
                </td>
                <td className="num">
                  <span
                    className={`signal-badge signal-${
                      m.signal === '买入' ? 'buy' : m.signal === '卖出' ? 'sell' : 'hold'
                    }`}
                  >
                    {m.signal}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SCREENER_SPEC: PanelSpec<'screener'> = {
  type: 'screener',
  component: ScreenerPanel,
  meta: {
    label: '筛选器',
    icon: 'filter_alt',
    w: 4,
    h: 9,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['SCR'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
