'use client'

// 雷达记分卡：组合六因子得分
// （移植自 OpenTerminalUI RadarScorecard；#18ffff 改主题 primary）

import {
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import type { RadarAxis } from '@/lib/viz-data'
import {
  TOOLTIP_CONTENT_STYLE,
  TOOLTIP_ITEM_STYLE,
  TOOLTIP_LABEL_STYLE,
  useVizTheme,
} from './theme'
import styles from './viz.module.css'

export function RadarScorecard({
  data,
  dataKey = 'value',
}: {
  data: RadarAxis[]
  dataKey?: string
}) {
  const t = useVizTheme()
  if (!data.length) return <div className={styles.empty}>暂无雷达数据</div>
  return (
    <div className={styles.fill}>
      <ResponsiveContainer>
        <RadarChart data={data}>
          <PolarGrid stroke={t.grid} />
          <PolarAngleAxis dataKey="axis" tick={{ fontSize: 11, fill: t.text }} />
          <Radar
            name="因子得分"
            dataKey={dataKey}
            stroke={t.primary}
            fill={t.primary}
            fillOpacity={0.35}
            isAnimationActive={false}
          />
          <Tooltip
            contentStyle={TOOLTIP_CONTENT_STYLE}
            labelStyle={TOOLTIP_LABEL_STYLE}
            itemStyle={TOOLTIP_ITEM_STYLE}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  )
}
