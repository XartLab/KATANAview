'use client'

// 风险敞口：持仓 × 实时报价 → 市值/盈亏/敞口占比。
import { useKdQuotes } from '@/lib/kd-feed/provider'
import { resolveSymbol } from '@/lib/kd-feed/fixtures'
import { INITIAL_POSITIONS } from '@/lib/terminal-data'
import { fmtChange, fmtPct } from '@/lib/market-data'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'

const RESOLVED = INITIAL_POSITIONS.map((p) => ({
  ...p,
  feed: resolveSymbol(p.symbol) ?? p.symbol,
}))
const FEED_SYMBOLS = [...new Set(RESOLVED.map((p) => p.feed))]

function money(v: number): string {
  const abs = Math.abs(v)
  const s = abs >= 1_000_000 ? (abs / 1_000_000).toFixed(2) + 'M' : abs >= 1000 ? (abs / 1000).toFixed(1) + 'K' : abs.toFixed(0)
  return (v < 0 ? '-' : '') + '$' + s
}

export function RiskExposurePanel(_props: PanelComponentProps) {
  const quotes = useKdQuotes(FEED_SYMBOLS)

  const rows = RESOLVED.map((p) => {
    const q = quotes[p.feed]
    const price = q?.last ?? p.avgCost
    const mv = price * p.qty
    const pnl = (price - p.avgCost) * p.qty
    const pnlPct = ((price - p.avgCost) / p.avgCost) * 100
    return { ...p, price, mv, pnl, pnlPct }
  })
  const gross = rows.reduce((a, r) => a + Math.abs(r.mv), 0)
  const totalPnl = rows.reduce((a, r) => a + r.pnl, 0)

  return (
    <div className="dk-body dk-scroll risk-exposure">
      <div className="risk-summary">
        <div className="risk-stat">
          <span className="risk-label">总市值</span>
          <span className="risk-val mono">{money(gross)}</span>
        </div>
        <div className="risk-stat">
          <span className="risk-label">未实现盈亏</span>
          <span className={`risk-val mono ${totalPnl >= 0 ? 'value-up' : 'value-down'}`}>
            {money(totalPnl)}
          </span>
        </div>
      </div>
      <table className="dk-table risk-table">
        <thead>
          <tr>
            <th>持仓</th>
            <th className="num">数量</th>
            <th className="num">盈亏</th>
            <th className="num">敞口</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.symbol}>
              <td>
                <span className="sym-code">{r.symbol}</span>
                <span className="dk-chip sm">{r.asset}</span>
              </td>
              <td className="num mono">{r.qty}</td>
              <td className={`num mono ${r.pnl >= 0 ? 'value-up' : 'value-down'}`}>
                {money(r.pnl)}
                <span className="risk-pct">{fmtPct(r.pnlPct)}</span>
              </td>
              <td className="num">
                <div className="risk-bar">
                  <span style={{ width: `${(Math.abs(r.mv) / gross) * 100}%` }} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
