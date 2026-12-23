// SPDX-License-Identifier: AGPL-3.0-only
// 2026-12-23 读取 XartLab/KatanaUI v0.8.0（MIT，见 LICENSE-katanaui）packages/react/src 下的
// blocks/meter/meter.test.tsx、quotes/metric-card.tsx 与 quant/calendar-heatmap.tsx。
import { Meter } from '@katana-ui/react/blocks'
import { MetricCard, MetricCardGrid } from '@katana-ui/react/quotes'
import { ChartParts } from './ChartParts'

// 库内限额测试的三种状态。与 loss-limits/UsageBar.tsx 一致，超额保留实际百分比。
const limits = {
  warnAt: 80,
  hardAt: 100,
  limitLabels: { warn: '预警 80%', hard: '限额 100%' },
}

export function WaveRisk({ id }: { id: string }) {
  if (id === 'wave-risk') {
    return (
      <>
        <Meter {...limits} label="总敞口" value={54} valueText="54% / 100%" tone="ok" />
        <Meter {...limits} label="保证金" value={86} valueText="86% / 100% · 预警" />
        <Meter {...limits} label="回撤" value={125} valueText="125% / 100% · 超额 25%" />
      </>
    )
  }
  // 只展示白板 book.ts 中 SIM-A 初始五笔已平仓交易的 computeStats 快照，口径同 journal/StatCards.tsx。
  if (id === 'wave-stats') {
    return (
      <MetricCardGrid label="SIM-A 已平仓交易统计" minWidth={200}>
        <MetricCard label="净盈亏 · 5 笔" value="−57.60" unit="USDT" />
        <MetricCard label="胜率 · 2 盈 / 3 亏" value="40%" />
        <MetricCard label="盈亏比" value="0.18" />
        <MetricCard label="期望值" value="−11.52" unit="USDT" />
        <MetricCard label="平均盈 / 亏 · USDT" value="+6.21 / −23.34" />
        <MetricCard label="最大回撤" value="−68.82" unit="USDT" />
      </MetricCardGrid>
    )
  }
  if (id === 'wave-calendar') return <ChartParts part="calendar" />
  return null
}
