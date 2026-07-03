'use client'

// 堆叠面积图：组合板块仓位占比按月演化
// （移植自 OpenTerminalUI StackedAreaChart；硬编码 COLORS 数组改
//  主题派生调色板，并补 Legend 便于分辨系列）

import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { StackedAreaRow } from '@/lib/viz-data'
import {
  TOOLTIP_CONTENT_STYLE,
  TOOLTIP_ITEM_STYLE,
  TOOLTIP_LABEL_STYLE,
  useVizTheme,
} from './theme'
import styles from './viz.module.css'

export function StackedAreaChart({
  data,
  x,
  keys,
}: {
  data: StackedAreaRow[]
  x: string
  keys: string[]
}) {
  const t = useVizTheme()
  const palette = [t.primary, t.up, t.down, t.accent, t.muted]
  return (
    <div className={styles.fill}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid stroke={t.grid} strokeDasharray="3 3" />
          <XAxis dataKey={x} stroke={t.text} tick={{ fontSize: 10, fill: t.text }} />
          <YAxis
            stroke={t.text}
            tick={{ fontSize: 10, fill: t.text }}
            width={38}
            tickFormatter={(v) => `${v}%`}
          />
          <Tooltip
            contentStyle={TOOLTIP_CONTENT_STYLE}
            labelStyle={TOOLTIP_LABEL_STYLE}
            itemStyle={TOOLTIP_ITEM_STYLE}
            formatter={(value) => `${value}%`}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {keys.map((key, index) => (
            <Area
              key={key}
              type="monotone"
              dataKey={key}
              stackId="stack"
              stroke={palette[index % palette.length]}
              fill={palette[index % palette.length]}
              fillOpacity={0.45}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
