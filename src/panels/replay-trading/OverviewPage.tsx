// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import type { Dec } from '../../ledger/num'
import type { ReplayReport } from '../../ledger/replay-report'
import { PerformanceChart } from '../journal/PerformanceChart'
import { equityBars, overviewCards } from './replay-trading-view'
import { ReportCards } from './ReportCards'

// 概览：数字卡加权益曲线。曲线只含已平盈亏（跟交易日志同口径，台账没有行情）；浮动盈亏单列在卡上，读 Gateway 的持仓。

export function OverviewPage({ report, floating }: { report: ReplayReport; floating: Dec | null }) {
  const bars = useMemo(() => equityBars(report), [report])
  return (
    <>
      <ReportCards cards={overviewCards(report, floating)} />
      <section className="kc-jr-panel" aria-label="权益曲线">
        <header>
          <h4>权益曲线</h4>
          <span className="kc-jr-sub">
            {report.cash === null ? '已平净盈亏' : '初始资金 + 已平净盈亏'}（{report.currency}），每平一笔一个点
          </span>
        </header>
        {bars.length > 0 ? (
          <PerformanceChart bars={bars} mode="cumulative" label="权益曲线" />
        ) : (
          <p className="kc-jr-empty-note">还没有平仓的成交：曲线从第一笔平仓开始画。</p>
        )}
      </section>
    </>
  )
}
