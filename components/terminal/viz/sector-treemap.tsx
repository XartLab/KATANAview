'use client'

// 板块树图：板块 → 成分股，面积=伪市值，颜色=涨跌幅
// （移植自 OpenTerminalUI SectorTreemap；纯绿单色改 CN 红涨绿跌
//  自定义 content，nameKey 属性在 recharts v3 已不需要）

import { ResponsiveContainer, Tooltip, Treemap } from 'recharts'
import type { TreemapSector } from '@/lib/viz-data'
import {
  TOOLTIP_CONTENT_STYLE,
  TOOLTIP_ITEM_STYLE,
  TOOLTIP_LABEL_STYLE,
  useVizTheme,
  withAlpha,
  type VizTheme,
} from './theme'
import styles from './viz.module.css'

type CellProps = {
  x?: number
  y?: number
  width?: number
  height?: number
  name?: string
  depth?: number
  changePct?: number
  theme: VizTheme
}

function TreemapCell(props: CellProps) {
  const { x = 0, y = 0, width = 0, height = 0, name, depth = 0, changePct, theme } = props
  if (depth === 0 || width <= 0 || height <= 0) return null
  const isLeaf = typeof changePct === 'number'
  const fill = isLeaf
    ? withAlpha(
        changePct >= 0 ? theme.up : theme.down,
        Math.min(0.9, 0.25 + Math.abs(changePct) / 4),
      )
    : 'transparent'
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={fill}
        stroke={depth === 1 ? theme.border : theme.surface}
        strokeWidth={depth === 1 ? 2 : 1}
      />
      {isLeaf && width > 48 && height > 30 ? (
        <>
          <text x={x + 5} y={y + 14} fill={theme.onSurface} fontSize={11} fontWeight={600}>
            {name}
          </text>
          <text x={x + 5} y={y + 27} fill={theme.onSurface} fontSize={10}>
            {changePct >= 0 ? '+' : ''}
            {changePct.toFixed(2)}%
          </text>
        </>
      ) : null}
    </g>
  )
}

export function SectorTreemap({ data }: { data: TreemapSector[] }) {
  const t = useVizTheme()
  if (!data.length) return <div className={styles.empty}>暂无板块数据</div>
  return (
    <div className={styles.fill}>
      <ResponsiveContainer>
        <Treemap
          data={data}
          dataKey="size"
          stroke={t.surface}
          isAnimationActive={false}
          content={<TreemapCell theme={t} />}
        >
          <Tooltip
            contentStyle={TOOLTIP_CONTENT_STYLE}
            labelStyle={TOOLTIP_LABEL_STYLE}
            itemStyle={TOOLTIP_ITEM_STYLE}
            formatter={(value: unknown) => [`${value} 亿`, '伪市值']}
          />
        </Treemap>
      </ResponsiveContainer>
    </div>
  )
}
