'use client'

// 箱线图：月度收益率分布五数概括（移植自 OpenTerminalUI BoxPlot，
// 源码为纯文本卡片，这里补上 CSS 水平箱须可视化）

import type { BoxPlotItem } from '@/lib/viz-data'
import styles from './viz.module.css'

export function BoxPlot({ data }: { data: BoxPlotItem[] }) {
  if (!data.length) return <div className={styles.empty}>暂无箱线数据</div>

  const lo = Math.min(...data.map((d) => d.min))
  const hi = Math.max(...data.map((d) => d.max))
  const span = hi - lo || 1
  const pos = (v: number) => ((v - lo) / span) * 100

  return (
    <div className={styles.scroll}>
      <div className={styles.listCol}>
        {data.slice(0, 8).map((item) => {
          const upward = item.q2 >= 0
          const color = upward ? 'var(--term-up)' : 'var(--term-down)'
          return (
            <div key={item.label} className={`${styles.card} md-typescale-body-small`}>
              <div className={`${styles.cardLabel} md-typescale-label-small`}>{item.label}</div>
              <div className={styles.boxRow}>
                <span className={`${styles.boxStats} md-typescale-label-small`}>
                  min {item.min} | q1 {item.q1} | 中位 {item.q2} | q3 {item.q3} | max {item.max}
                </span>
                <div className={styles.boxTrack}>
                  <div
                    className={styles.boxWhisker}
                    style={{ left: `${pos(item.min)}%`, width: `${pos(item.max) - pos(item.min)}%` }}
                  />
                  <div className={styles.boxEnd} style={{ left: `${pos(item.min)}%` }} />
                  <div className={styles.boxEnd} style={{ left: `${pos(item.max)}%` }} />
                  <div
                    className={styles.boxIqr}
                    style={{
                      left: `${pos(item.q1)}%`,
                      width: `${Math.max(0.5, pos(item.q3) - pos(item.q1))}%`,
                      background: `color-mix(in srgb, ${color} 30%, transparent)`,
                      border: `1px solid ${color}`,
                    }}
                  />
                  <div className={styles.boxMedian} style={{ left: `${pos(item.q2)}%` }} />
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
