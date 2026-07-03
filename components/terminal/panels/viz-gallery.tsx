'use client'

/**
 * 图表库面板（Viz Gallery）—— 接线说明（供 dashboard 集成者使用）：
 * - PanelType key 建议：'viz'
 * - PANEL_META 建议：{ label: '图表库', icon: 'monitoring', w: 6, h: 12, minW: 4, minH: 8 }
 * - 命令：'VIZ' · 分类：分析
 * - 本面板无 symbol 上下文，仅需 onClose；13 种图表内置切换。
 *
 * 图表移植自 OpenTerminalUI equity/screener/viz（recharts 3），
 * 假数据见 lib/viz-data.ts（mulberry32 确定性生成）。
 */

import { useMemo, useState } from 'react'
import {
  HISTOGRAM_THRESHOLD,
  STACKED_AREA_KEYS,
  buildVizGalleryData,
} from '@/lib/viz-data'
import { PanelShell } from '../panel-shell'
import { BoxPlot } from '../viz/box-plot'
import { BubbleChart } from '../viz/bubble-chart'
import { CandlestickGallery } from '../viz/candlestick-gallery'
import { ComparisonBars } from '../viz/comparison-bars'
import { DistributionHistogram } from '../viz/distribution-histogram'
import { GaugeDial } from '../viz/gauge-dial'
import { HeatmapGrid } from '../viz/heatmap-grid'
import { RRGQuadrant } from '../viz/rrg-quadrant'
import { RadarScorecard } from '../viz/radar-scorecard'
import { ScatterPlot } from '../viz/scatter-plot'
import { ScorecardGrid } from '../viz/scorecard-grid'
import { SectorTreemap } from '../viz/sector-treemap'
import { StackedAreaChart } from '../viz/stacked-area-chart'
import styles from './viz-gallery.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type ChartKey =
  | 'box'
  | 'bubble'
  | 'candles'
  | 'bars'
  | 'histogram'
  | 'gauge'
  | 'heatmap'
  | 'rrg'
  | 'radar'
  | 'scatter'
  | 'scorecard'
  | 'treemap'
  | 'area'

const CHART_TABS: Array<{ key: ChartKey; label: string }> = [
  { key: 'box', label: '箱线图' },
  { key: 'bubble', label: '气泡图' },
  { key: 'candles', label: 'K线画廊' },
  { key: 'bars', label: '对比条形' },
  { key: 'histogram', label: '分布直方图' },
  { key: 'gauge', label: '仪表盘' },
  { key: 'heatmap', label: '热力格' },
  { key: 'rrg', label: 'RRG轮动象限' },
  { key: 'radar', label: '雷达记分卡' },
  { key: 'scatter', label: '散点图' },
  { key: 'scorecard', label: '记分卡格' },
  { key: 'treemap', label: '板块树图' },
  { key: 'area', label: '堆叠面积图' },
]

export function VizGalleryPanel({ onClose }: { onClose?: () => void }) {
  const [active, setActive] = useState<ChartKey>('treemap')
  const data = useMemo(() => buildVizGalleryData(), [])
  const activeLabel = CHART_TABS.find((c) => c.key === active)?.label ?? ''

  return (
    <PanelShell
      icon="monitoring"
      title="图表库 VIZ"
      hint={activeLabel}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className={`screener-filters ${styles.switcher}`}>
        {CHART_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`chip-btn no-drag md-typescale-label-small ${active === tab.key ? 'chip-active' : ''}`}
            aria-pressed={active === tab.key}
            onClick={() => setActive(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className={styles.canvas}>
        {active === 'box' ? <BoxPlot data={data.box} /> : null}
        {active === 'bubble' ? (
          <BubbleChart
            data={data.bubble}
            x="x"
            y="y"
            size="size"
            xLabel="市盈率"
            yLabel="营收增速 %"
            sizeLabel="伪市值(亿)"
          />
        ) : null}
        {active === 'candles' ? <CandlestickGallery data={data.candles} /> : null}
        {active === 'bars' ? <ComparisonBars data={data.bars} /> : null}
        {active === 'histogram' ? (
          <DistributionHistogram data={data.histogram} threshold={HISTOGRAM_THRESHOLD} />
        ) : null}
        {active === 'gauge' ? (
          <GaugeDial
            value={data.gauge.value}
            min={data.gauge.min}
            max={data.gauge.max}
            label={data.gauge.label}
          />
        ) : null}
        {active === 'heatmap' ? <HeatmapGrid data={data.heatmap} /> : null}
        {active === 'rrg' ? <RRGQuadrant data={data.rrg} /> : null}
        {active === 'radar' ? <RadarScorecard data={data.radar} /> : null}
        {active === 'scatter' ? (
          <ScatterPlot data={data.scatter} x="x" y="y" xLabel="市盈率" yLabel="ROE %" />
        ) : null}
        {active === 'scorecard' ? (
          <ScorecardGrid labels={data.scorecard.labels} components={data.scorecard.components} />
        ) : null}
        {active === 'treemap' ? <SectorTreemap data={data.treemap} /> : null}
        {active === 'area' ? (
          <StackedAreaChart data={data.area} x="month" keys={STACKED_AREA_KEYS} />
        ) : null}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const VIZ_GALLERY_SPEC: PanelSpec<'viz'> = {
  type: 'viz',
  component: VizGalleryPanel,
  meta: {
    label: '图表库',
    icon: 'bar_chart',
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['VIZ'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
