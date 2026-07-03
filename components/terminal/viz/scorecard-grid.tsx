'use client'

// 记分卡格：因子规则 通过/未达
// （移植自 OpenTerminalUI ScorecardGrid；PASS/FAIL 改中文，CN 红涨=通过）

import styles from './viz.module.css'

export function ScorecardGrid({ labels, components }: { labels: string[]; components: number[] }) {
  if (!labels.length) return <div className={styles.empty}>暂无记分数据</div>
  return (
    <div className={styles.scroll}>
      <div className={styles.scoreGrid}>
        {labels.map((label, index) => {
          const ok = components[index] === 1
          const color = ok ? 'var(--term-up)' : 'var(--term-down)'
          return (
            <div
              key={label}
              className={`${styles.scoreCell} ${ok ? 'value-up' : 'value-down'}`}
              style={{ borderColor: color }}
            >
              <div className="md-typescale-label-small">{label}</div>
              <div className={`${styles.scoreVerdict} md-typescale-label-medium`}>
                {ok ? '通过' : '未达'}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
