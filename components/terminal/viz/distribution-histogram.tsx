'use client'

// 分布直方图：日收益率分布
// （移植自 OpenTerminalUI DistributionHistogram；硬编码配色改主题
//  cssVar，柱色按 bin 正负走 CN 红涨绿跌）

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { HistogramBin } from '@/lib/viz-data'
import {
  TOOLTIP_CONTENT_STYLE,
  TOOLTIP_ITEM_STYLE,
  TOOLTIP_LABEL_STYLE,
  useVizTheme,
  withAlpha,
} from './theme'
import styles from './viz.module.css'

export function DistributionHistogram({
  data,
  threshold,
}: {
  data: HistogramBin[]
  threshold?: number
}) {
  const t = useVizTheme()
  return (
    <div className={styles.fill}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid stroke={t.grid} strokeDasharray="3 3" />
          <XAxis
            dataKey="bin"
            stroke={t.text}
            tick={{ fontSize: 10, fill: t.text }}
            tickFormatter={(v: number) => `${v}%`}
            interval="preserveStartEnd"
          />
          <YAxis stroke={t.text} tick={{ fontSize: 10, fill: t.text }} width={34} />
          <Tooltip
            contentStyle={TOOLTIP_CONTENT_STYLE}
            labelStyle={TOOLTIP_LABEL_STYLE}
            itemStyle={TOOLTIP_ITEM_STYLE}
            cursor={{ fill: withAlpha(t.text, 0.08) }}
            labelFormatter={(v: unknown) => `日收益率 ${String(v)}%`}
          />
          <Bar dataKey="count" name="家数" isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.bin} fill={d.bin >= 0 ? t.up : t.down} />
            ))}
          </Bar>
          {typeof threshold === 'number' ? (
            <ReferenceLine x={threshold} stroke={t.primary} strokeDasharray="4 2" />
          ) : null}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
