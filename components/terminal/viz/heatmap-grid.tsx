'use client'

// 热力格：板块 × 区间涨跌幅矩阵
// （移植自 OpenTerminalUI HeatmapGrid；源码为扁平卡片流，这里按组件本意
//  排成 行=板块 / 列=区间 的矩阵；配色改 CN 红涨绿跌 color-mix 渐强）

import { HEATMAP_COLS, type HeatmapCell } from '@/lib/viz-data'
import styles from './viz.module.css'

export function HeatmapGrid({ data }: { data: HeatmapCell[] }) {
  if (!data.length) return <div className={styles.empty}>暂无热力数据</div>

  const rows: string[] = []
  for (const cell of data) if (!rows.includes(cell.row)) rows.push(cell.row)
  const cols = HEATMAP_COLS
  const maxAbs = Math.max(1, ...data.map((c) => Math.abs(c.value)))
  const cellOf = (row: string, col: string) => data.find((c) => c.row === row && c.col === col)

  return (
    <div className={styles.scroll}>
      <div className={styles.heatGrid}>
        <span />
        {cols.map((c) => (
          <span key={c} className={`${styles.heatHead} md-typescale-label-small`}>
            {c}
          </span>
        ))}
        {rows.map((row) => (
          <RowCells key={row} row={row} cols={cols} cellOf={cellOf} maxAbs={maxAbs} />
        ))}
      </div>
    </div>
  )
}

function RowCells({
  row,
  cols,
  cellOf,
  maxAbs,
}: {
  key?: string
  row: string
  cols: string[]
  cellOf: (row: string, col: string) => HeatmapCell | undefined
  maxAbs: number
}) {
  return (
    <>
      <span className={`${styles.heatRowLabel} md-typescale-label-small`}>{row}</span>
      {cols.map((col) => {
        const cell = cellOf(row, col)
        if (!cell) return <span key={col} />
        const intensity = Math.round(Math.min(1, Math.abs(cell.value) / maxAbs) * 72) + 8
        const base = cell.value >= 0 ? 'var(--term-up)' : 'var(--term-down)'
        return (
          <span
            key={col}
            className={`${styles.heatCell} md-typescale-label-small`}
            style={{ background: `color-mix(in srgb, ${base} ${intensity}%, transparent)` }}
            title={`${row} · ${col} ${cell.value >= 0 ? '+' : ''}${cell.value.toFixed(1)}%`}
          >
            {cell.value >= 0 ? '+' : ''}
            {cell.value.toFixed(1)}%
          </span>
        )
      })}
    </>
  )
}
