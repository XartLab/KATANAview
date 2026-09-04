'use client'

import { useMemo, useState } from 'react'
import {
  fmtPctSigned,
  fmtPctPlain,
  fmtRatio,
  type BacktestResult,
} from '@/lib/backtest-lab-data'

type RankKey = 'cagr' | 'sharpe' | 'calmar' | 'maxDrawdown' | 'winRate' | 'totalReturn'

const RANK_OPTIONS: { key: RankKey; label: string; better: 'high' | 'low' }[] = [
  { key: 'cagr', label: '年化收益', better: 'high' },
  { key: 'sharpe', label: '夏普', better: 'high' },
  { key: 'calmar', label: '卡玛', better: 'high' },
  { key: 'maxDrawdown', label: '最大回撤', better: 'low' },
  { key: 'winRate', label: '胜率', better: 'high' },
  { key: 'totalReturn', label: '总收益', better: 'high' },
]

/** 迷你权益 sparkline（归一化） */
function Sparkline({ result }: { result: BacktestResult }) {
  const path = useMemo(() => {
    const eq = result.equity
    const step = Math.max(1, Math.floor(eq.length / 60))
    const pts: number[] = []
    for (let i = 0; i < eq.length; i += step) pts.push(eq[i].equity)
    pts.push(eq[eq.length - 1].equity)
    const min = Math.min(...pts)
    const max = Math.max(...pts)
    const span = max - min || 1
    const w = 120
    const h = 30
    return pts
      .map((v, i) => {
        const x = (i / (pts.length - 1)) * w
        const y = h - ((v - min) / span) * h
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [result])

  const positive = result.metrics.totalReturn >= 0
  return (
    <svg viewBox="0 0 120 30" className="bt-spark" preserveAspectRatio="none" aria-hidden="true">
      <path
        d={path}
        fill="none"
        stroke={positive ? 'var(--term-up)' : 'var(--term-down)'}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function StrategyComparison({
  results,
  onSelect,
  selectedId,
}: {
  results: BacktestResult[]
  onSelect?: (id: string) => void
  selectedId?: string
}) {
  const [rankKey, setRankKey] = useState<RankKey>('sharpe')

  const ranked = useMemo(() => {
    const opt = RANK_OPTIONS.find((o) => o.key === rankKey)!
    const key: RankKey = rankKey
    const sorted = [...results].sort((a, b) => {
      const av = a.metrics[key]
      const bv = b.metrics[key]
      return opt.better === 'high' ? bv - av : av - bv
    })
    return sorted
  }, [results, rankKey])

  return (
    <div className="bt-compare">
      <div className="bt-compare-toolbar">
        <span className="md-typescale-label-medium bt-compare-label">排序依据</span>
        <div className="bt-filter-group">
          {RANK_OPTIONS.map((o) => (
            <button
              key={o.key}
              className={`bt-chip md-typescale-label-small ${rankKey === o.key ? 'active' : ''}`}
              onClick={() => setRankKey(o.key)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bt-blotter-scroll">
        <table className="bt-table bt-compare-table">
          <thead>
            <tr>
              <th className="bt-rank-col">#</th>
              <th>策略</th>
              <th className="bt-num">走势</th>
              <th className="bt-num">总收益</th>
              <th className="bt-num">年化</th>
              <th className="bt-num">夏普</th>
              <th className="bt-num">卡玛</th>
              <th className="bt-num">最大回撤</th>
              <th className="bt-num">胜率</th>
              <th className="bt-num">交易数</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((r: BacktestResult, i: number) => (
              <tr
                key={r.id}
                className={`${selectedId === r.id ? 'bt-row-active' : ''} ${onSelect ? 'bt-row-click' : ''}`}
                onClick={onSelect ? () => onSelect(r.id) : undefined}
              >
                <td className="bt-rank-col">
                  <span className={`bt-rank bt-rank-${i + 1 <= 3 ? i + 1 : 'n'}`}>{i + 1}</span>
                </td>
                <td>
                  <div className="bt-strat-name">{r.name}</div>
                  <div className="bt-strat-meta md-typescale-label-small">
                    {r.symbol} · {r.timeframe}
                  </div>
                </td>
                <td className="bt-num">
                  <Sparkline result={r} />
                </td>
                <td className={`bt-num ${r.metrics.totalReturn >= 0 ? 'up' : 'down'}`}>
                  {fmtPctSigned(r.metrics.totalReturn)}
                </td>
                <td className={`bt-num ${r.metrics.cagr >= 0 ? 'up' : 'down'}`}>
                  {fmtPctSigned(r.metrics.cagr)}
                </td>
                <td className="bt-num">{fmtRatio(r.metrics.sharpe)}</td>
                <td className="bt-num">{fmtRatio(r.metrics.calmar)}</td>
                <td className="bt-num down">{fmtPctSigned(r.metrics.maxDrawdown)}</td>
                <td className="bt-num">{fmtPctPlain(r.metrics.winRate, 1)}</td>
                <td className="bt-num bt-muted">{r.metrics.totalTrades}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
