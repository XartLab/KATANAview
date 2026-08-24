'use client'

// RRG 轮动象限：板块相对强度(x) × 动量(y)
// （移植自 OpenTerminalUI RRGQuadrant 的绝对定位结构，
//  补齐四象限中文标注与轨迹点；CN 约定领先=红、落后=绿）

import type { RRGPoint } from '@/lib/viz-data'
import styles from './viz.module.css'

function quadrantColor(x: number, y: number): string {
  if (x >= 0 && y >= 0) return 'var(--term-up)' // 领先
  if (x < 0 && y < 0) return 'var(--term-down)' // 落后
  if (x < 0 && y >= 0) return 'var(--term-series-accent, var(--md-sys-color-primary))' // 改善
  return 'var(--md-sys-color-on-surface-variant)' // 转弱
}

export function RRGQuadrant({ data }: { data: RRGPoint[] }) {
  if (!data.length) return <div className={styles.empty}>暂无轮动数据</div>
  return (
    <div className={styles.rrgWrap}>
      <div className={styles.rrgAxisV} />
      <div className={styles.rrgAxisH} />

      <span
        className={`${styles.rrgQuadLabel} md-typescale-label-small`}
        style={{ top: 0, left: 0, color: 'var(--term-series-accent, var(--md-sys-color-primary))' }}
      >
        改善
      </span>
      <span
        className={`${styles.rrgQuadLabel} md-typescale-label-small`}
        style={{ top: 0, right: 0, color: 'var(--term-up)' }}
      >
        领先
      </span>
      <span
        className={`${styles.rrgQuadLabel} md-typescale-label-small`}
        style={{ bottom: 0, left: 0, color: 'var(--term-down)' }}
      >
        落后
      </span>
      <span
        className={`${styles.rrgQuadLabel} md-typescale-label-small`}
        style={{ bottom: 0, right: 0, color: 'var(--md-sys-color-on-surface-variant)' }}
      >
        转弱
      </span>

      {data.slice(0, 20).map((item) => {
        const color = quadrantColor(item.x, item.y)
        return (
          <div key={item.label}>
            {item.trail.map((p, i) => (
              <span
                key={`${item.label}-t${i}`}
                className={styles.rrgTrailDot}
                style={{
                  left: `${50 + p.x}%`,
                  top: `${50 - p.y}%`,
                  background: color,
                }}
              />
            ))}
            <div
              className={styles.rrgNode}
              style={{ left: `${50 + item.x}%`, top: `${50 - item.y}%` }}
              title={`${item.label} 强度 ${item.x.toFixed(1)} / 动量 ${item.y.toFixed(1)}`}
            >
              <span className={styles.rrgDot} style={{ background: color }} />
              <span className={`${styles.rrgLabel} md-typescale-label-small`}>{item.label}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
