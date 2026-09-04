'use client'

import { useMemo, useState } from 'react'
import {
  fmtPctSigned,
  fmtMoney,
  type Trade,
} from '@/lib/backtest-lab-data'

type SortKey = 'exitDate' | 'pnl' | 'pnlPct' | 'holdingDays' | 'symbol'
type FilterKey = 'all' | 'win' | 'loss' | 'long' | 'short'

function sortValue(trade: Trade, key: SortKey): number | string {
  switch (key) {
    case 'exitDate':
      return trade.exitDate
    case 'pnl':
      return trade.pnl
    case 'pnlPct':
      return trade.pnlPct
    case 'holdingDays':
      return trade.holdingDays
    case 'symbol':
      return trade.symbol
  }
}

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'win', label: '盈利' },
  { key: 'loss', label: '亏损' },
  { key: 'long', label: '多头' },
  { key: 'short', label: '空头' },
]

export function TradeBlotter({
  trades,
  maxRows,
}: {
  trades: Trade[]
  /** 限制显示行数（展示页用小样本） */
  maxRows?: number
}) {
  const [filter, setFilter] = useState<FilterKey>('all')
  const [sortKey, setSortKey] = useState<SortKey>('exitDate')
  const [asc, setAsc] = useState(false)

  const rows = useMemo(() => {
    let list = trades.filter((t) => {
      if (filter === 'win') return t.status === 'WIN'
      if (filter === 'loss') return t.status === 'LOSS'
      if (filter === 'long') return t.side === 'LONG'
      if (filter === 'short') return t.side === 'SHORT'
      return true
    })
    list = [...list].sort((a, b) => {
      const av = sortValue(a, sortKey)
      const bv = sortValue(b, sortKey)
      if (typeof av === 'string' && typeof bv === 'string') {
        return asc ? av.localeCompare(bv) : bv.localeCompare(av)
      }
      if (typeof av === 'number' && typeof bv === 'number') {
        return asc ? av - bv : bv - av
      }
      return 0
    })
    if (maxRows) list = list.slice(0, maxRows)
    return list
  }, [trades, filter, sortKey, asc, maxRows])

  const summary = useMemo(() => {
    const filtered = trades.filter((t) => {
      if (filter === 'win') return t.status === 'WIN'
      if (filter === 'loss') return t.status === 'LOSS'
      if (filter === 'long') return t.side === 'LONG'
      if (filter === 'short') return t.side === 'SHORT'
      return true
    })
    const net = filtered.reduce((a, t) => a + t.pnl, 0)
    const wins = filtered.filter((t) => t.status === 'WIN').length
    return {
      count: filtered.length,
      net,
      winRate: filtered.length ? wins / filtered.length : 0,
    }
  }, [trades, filter])

  function toggleSort(k: SortKey) {
    if (sortKey === k) setAsc((v: boolean) => !v)
    else {
      setSortKey(k)
      setAsc(false)
    }
  }

  function sortIcon(k: SortKey) {
    if (sortKey !== k) return 'unfold_more'
    return asc ? 'arrow_upward' : 'arrow_downward'
  }

  return (
    <div className="bt-blotter">
      <div className="bt-blotter-toolbar">
        <div className="bt-filter-group">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              className={`bt-chip md-typescale-label-small ${filter === f.key ? 'active' : ''}`}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="bt-blotter-summary md-typescale-label-small">
          <span>{summary.count} 笔</span>
          <span>
            胜率 <b>{(summary.winRate * 100).toFixed(1)}%</b>
          </span>
          <span>
            净盈亏{' '}
            <b className={summary.net >= 0 ? 'up' : 'down'}>{fmtMoney(summary.net)}</b>
          </span>
        </div>
      </div>

      <div className="bt-blotter-scroll">
        <table className="bt-table">
          <thead>
            <tr>
              <th className="bt-th-sort" onClick={() => toggleSort('symbol')}>
                <span>标的</span>
                <md-icon class="bt-sort-ic">{sortIcon('symbol')}</md-icon>
              </th>
              <th>方向</th>
              <th className="bt-num">入场</th>
              <th className="bt-num">出场</th>
              <th className="bt-th-sort bt-num" onClick={() => toggleSort('holdingDays')}>
                <span>持仓</span>
                <md-icon class="bt-sort-ic">{sortIcon('holdingDays')}</md-icon>
              </th>
              <th className="bt-th-sort bt-num" onClick={() => toggleSort('pnlPct')}>
                <span>收益率</span>
                <md-icon class="bt-sort-ic">{sortIcon('pnlPct')}</md-icon>
              </th>
              <th className="bt-th-sort bt-num" onClick={() => toggleSort('pnl')}>
                <span>盈亏</span>
                <md-icon class="bt-sort-ic">{sortIcon('pnl')}</md-icon>
              </th>
              <th className="bt-th-sort bt-num" onClick={() => toggleSort('exitDate')}>
                <span>平仓日</span>
                <md-icon class="bt-sort-ic">{sortIcon('exitDate')}</md-icon>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t: Trade) => (
              <tr key={t.id}>
                <td className="bt-sym">{t.symbol}</td>
                <td>
                  <span className={`bt-side bt-side-${t.side.toLowerCase()}`}>
                    {t.side === 'LONG' ? '多' : '空'}
                  </span>
                </td>
                <td className="bt-num">{t.entryPrice}</td>
                <td className="bt-num">{t.exitPrice}</td>
                <td className="bt-num bt-muted">{t.holdingDays}d</td>
                <td className={`bt-num ${t.pnlPct >= 0 ? 'up' : 'down'}`}>
                  {fmtPctSigned(t.pnlPct)}
                </td>
                <td className={`bt-num ${t.pnl >= 0 ? 'up' : 'down'}`}>
                  {fmtMoney(t.pnl)}
                </td>
                <td className="bt-num bt-muted">{t.exitDate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
