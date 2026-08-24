'use client'

// 仪表盘：市场情绪指数
// （移植自 OpenTerminalUI GaugeDial；修正了源码指针角度公式——原实现
//  pct=0 时指向正上方而非左端——并改为 viewBox 自适应 + 主题色）

import styles from './viz.module.css'

const CX = 110
const CY = 100
const R = 70

function arcPoint(pct: number): { x: number; y: number } {
  // pct=0 → 左端(40,100)，pct=0.5 → 顶部，pct=1 → 右端(180,100)
  const rad = Math.PI * (1 + pct)
  return { x: CX + R * Math.cos(rad), y: CY + R * Math.sin(rad) }
}

export function GaugeDial({
  value,
  min = 0,
  max = 100,
  label,
}: {
  value: number
  min?: number
  max?: number
  label?: string
}) {
  const pct = Math.max(0, Math.min(1, (value - min) / (max - min || 1)))
  const needle = arcPoint(pct)
  const valueEnd = arcPoint(pct)
  const start = arcPoint(0)
  const end = arcPoint(1)
  // 情绪偏多(≥50%)用 CN 红涨色，偏空用绿跌色
  const moodColor = pct >= 0.5 ? 'var(--term-up)' : 'var(--term-down)'

  return (
    <div className={styles.gaugeWrap}>
      <svg
        viewBox="0 0 220 150"
        className={styles.gaugeSvg}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={label ?? '仪表盘'}
      >
        <path
          d={`M${start.x} ${start.y} A${R} ${R} 0 0 1 ${end.x} ${end.y}`}
          style={{ stroke: 'var(--term-chart-grid)' }}
          strokeWidth={10}
          fill="none"
          strokeLinecap="round"
        />
        {pct > 0.01 ? (
          <path
            d={`M${start.x} ${start.y} A${R} ${R} 0 0 1 ${valueEnd.x} ${valueEnd.y}`}
            style={{ stroke: moodColor }}
            strokeWidth={10}
            fill="none"
            strokeLinecap="round"
          />
        ) : null}
        <line
          x1={CX}
          y1={CY}
          x2={needle.x}
          y2={needle.y}
          style={{ stroke: 'var(--term-series-accent, var(--md-sys-color-primary))' }}
          strokeWidth={3}
        />
        <circle cx={CX} cy={CY} r={4} style={{ fill: 'var(--term-series-accent, var(--md-sys-color-primary))' }} />
        <text
          x={CX}
          y={CY + 24}
          textAnchor="middle"
          style={{ fill: 'var(--md-sys-color-on-surface)' }}
          fontSize={18}
          fontWeight={600}
        >
          {value.toFixed(1)}
        </text>
        {label ? (
          <text
            x={CX}
            y={CY + 42}
            textAnchor="middle"
            style={{ fill: 'var(--md-sys-color-on-surface-variant)' }}
            fontSize={11}
          >
            {label}
          </text>
        ) : null}
        <text
          x={start.x - 6}
          y={CY + 16}
          textAnchor="start"
          style={{ fill: 'var(--md-sys-color-on-surface-variant)' }}
          fontSize={10}
        >
          恐惧 {min}
        </text>
        <text
          x={end.x + 6}
          y={CY + 16}
          textAnchor="end"
          style={{ fill: 'var(--md-sys-color-on-surface-variant)' }}
          fontSize={10}
        >
          贪婪 {max}
        </text>
      </svg>
    </div>
  )
}
