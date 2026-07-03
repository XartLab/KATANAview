'use client'

// 散点图：通用 x/y(/z) 散点（移植自 OpenTerminalUI ScatterPlot；
// 保留字段名驱动的通用 props，配色改主题 cssVar）

import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts'
import {
  TOOLTIP_CONTENT_STYLE,
  TOOLTIP_ITEM_STYLE,
  TOOLTIP_LABEL_STYLE,
  useVizTheme,
  withAlpha,
} from './theme'
import styles from './viz.module.css'

export function ScatterPlot({
  data,
  x,
  y,
  z,
  xLabel,
  yLabel,
  zLabel,
}: {
  data: Array<Record<string, unknown>>
  x: string
  y: string
  z?: string
  xLabel?: string
  yLabel?: string
  zLabel?: string
}) {
  const t = useVizTheme()
  if (!data.length) return <div className={styles.empty}>暂无散点数据</div>
  return (
    <div className={styles.fill}>
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid stroke={t.grid} strokeDasharray="3 3" />
          <XAxis
            type="number"
            dataKey={x}
            name={xLabel ?? x}
            stroke={t.text}
            tick={{ fontSize: 10, fill: t.text }}
            domain={['auto', 'auto']}
          />
          <YAxis
            type="number"
            dataKey={y}
            name={yLabel ?? y}
            stroke={t.text}
            tick={{ fontSize: 10, fill: t.text }}
            width={38}
            domain={['auto', 'auto']}
          />
          {z ? <ZAxis type="number" dataKey={z} name={zLabel ?? z} range={[40, 260]} /> : null}
          <Tooltip
            cursor={{ strokeDasharray: '3 3', stroke: t.text }}
            contentStyle={TOOLTIP_CONTENT_STYLE}
            labelStyle={TOOLTIP_LABEL_STYLE}
            itemStyle={TOOLTIP_ITEM_STYLE}
          />
          <Scatter
            data={data}
            fill={withAlpha(t.primary, 0.75)}
            stroke={t.primary}
            isAnimationActive={false}
          />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  )
}
