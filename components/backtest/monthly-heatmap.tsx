'use client'

import { useMemo, type CSSProperties } from 'react'
import {
  fmtPctSigned,
  monthLabel,
  type MonthlyReturn,
} from '@/lib/backtest-lab-data'

type Props = {
  data: MonthlyReturn[]
}

/** 依据收益率返回背景色（绿涨红跌，随强度渐变） */
function cellStyle(ret: number | undefined, maxAbs: number): CSSProperties {
  if (ret === undefined) {
    return { background: 'var(--md-sys-color-surface-variant)', opacity: 0.35 }
  }
  const intensity = Math.min(1, Math.abs(ret) / (maxAbs || 1))
  // 0.12 起步，避免过淡
  const alpha = 0.14 + intensity * 0.72
  const color = ret >= 0 ? 'var(--term-up)' : 'var(--term-down)'
  return {
    background: `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`,
  }
}

export function MonthlyHeatmap({ data }: Props) {
  const { years, matrix, yearTotals, maxAbs } = useMemo(() => {
    const years: number[] = [...new Set(data.map((d) => d.year))].sort()
    const matrix = new Map<string, number>()
    for (const d of data) matrix.set(`${d.year}-${d.month}`, d.ret)
    const maxAbs = Math.max(...data.map((d) => Math.abs(d.ret)), 0.001)

    // 年度累计收益（复利）
    const yearTotals = new Map<number, number>()
    for (const y of years) {
      let acc = 1
      for (let m = 0; m < 12; m++) {
        const r = matrix.get(`${y}-${m}`)
        if (r !== undefined) acc *= 1 + r
      }
      yearTotals.set(y, acc - 1)
    }
    return { years, matrix, yearTotals, maxAbs }
  }, [data])

  return (
    <div className="bt-heatmap">
      <table className="bt-heatmap-table">
        <thead>
          <tr>
            <th className="bt-hm-corner md-typescale-label-small">年 \ 月</th>
            {Array.from({ length: 12 }, (_, m) => (
              <th key={m} className="bt-hm-month md-typescale-label-small">
                {monthLabel(m)}
              </th>
            ))}
            <th className="bt-hm-total-head md-typescale-label-small">年度</th>
          </tr>
        </thead>
        <tbody>
          {years.map((y) => (
            <tr key={y}>
              <th className="bt-hm-year md-typescale-label-small">{y}</th>
              {Array.from({ length: 12 }, (_, m) => {
                const ret = matrix.get(`${y}-${m}`)
                return (
                  <td
                    key={m}
                    className="bt-hm-cell md-typescale-label-small"
                    style={cellStyle(ret, maxAbs)}
                    title={ret !== undefined ? `${y}年${monthLabel(m)}：${fmtPctSigned(ret)}` : '无数据'}
                  >
                    {ret !== undefined ? (ret * 100).toFixed(1) : ''}
                  </td>
                )
              })}
              {(() => {
                const t = yearTotals.get(y) ?? 0
                return (
                  <td
                    className={`bt-hm-total md-typescale-label-small ${t >= 0 ? 'up' : 'down'}`}
                  >
                    {fmtPctSigned(t)}
                  </td>
                )
              })()}
            </tr>
          ))}
        </tbody>
      </table>

      {/* 色标图例 */}
      <div className="bt-hm-legend md-typescale-label-small">
        <span>{fmtPctSigned(-maxAbs)}</span>
        <div className="bt-hm-scale" aria-hidden="true">
          {Array.from({ length: 11 }, (_, i) => {
            const t = i / 10
            const v = -maxAbs + t * 2 * maxAbs
            return <i key={i} style={cellStyle(v, maxAbs)} />
          })}
        </div>
        <span>{fmtPctSigned(maxAbs)}</span>
      </div>
    </div>
  )
}
