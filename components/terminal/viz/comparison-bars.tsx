'use client'

// 对比条形：营收增速 vs 利润增速 双轨条形
// （移植自 OpenTerminalUI ComparisonBars，Tailwind 网格改 CSS Module）

import type { ComparisonRow } from '@/lib/viz-data'
import styles from './viz.module.css'

export function ComparisonBars({
  data,
  leftTitle = '营收增速',
  rightTitle = '利润增速',
}: {
  data: ComparisonRow[]
  leftTitle?: string
  rightTitle?: string
}) {
  if (!data.length) return <div className={styles.empty}>暂无对比数据</div>
  return (
    <div className={styles.scroll}>
      <div className={`${styles.compHead} md-typescale-label-small`}>
        <span />
        <span>{leftTitle}</span>
        <span>{rightTitle}</span>
      </div>
      <div className={styles.listCol} style={{ gap: 6 }}>
        {data.map((row) => (
          <div key={row.label} className={styles.compRow}>
            <span className={`${styles.compLabel} md-typescale-label-small`} title={row.label}>
              {row.label}
            </span>
            <div className={styles.compCell}>
              <div className={styles.compTrack}>
                <div
                  className={styles.compFill}
                  style={{
                    width: `${Math.min(100, row.left)}%`,
                    background: 'var(--term-series-accent, var(--md-sys-color-primary))',
                  }}
                />
              </div>
              <span className={`${styles.compValue} md-typescale-label-small`}>
                {row.leftValue >= 0 ? '+' : ''}
                {row.leftValue}%
              </span>
            </div>
            <div className={styles.compCell}>
              <div className={styles.compTrack}>
                <div
                  className={styles.compFill}
                  style={{
                    width: `${Math.min(100, row.right)}%`,
                    background: row.rightValue >= 0 ? 'var(--term-up)' : 'var(--term-down)',
                  }}
                />
              </div>
              <span
                className={`${styles.compValue} md-typescale-label-small ${row.rightValue >= 0 ? 'value-up' : 'value-down'}`}
              >
                {row.rightValue >= 0 ? '+' : ''}
                {row.rightValue}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
