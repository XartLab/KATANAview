import { useMemo } from 'react'
import type { Dec } from '../../ledger/num'
import type { ReplayReport } from '../../ledger/replay-report'
import { PerformanceChart } from '../journal/PerformanceChart'
import { equityBars, equityLabels, overviewCards } from './replay-trading-view'
import { useReplayZone } from './replay-zone'
import { ReportCards } from './ReportCards'

// 概览：数字卡加权益曲线。曲线只含已平盈亏（跟交易日志同口径，台账没有行情）；浮动盈亏单列在卡上，读 Gateway 的持仓。

export function OverviewPage({ report, floating }: { report: ReplayReport; floating: Dec | null }) {
  const zone = useReplayZone(report.meta.instrument)
  // 回放放着时账户的「记到哪一刻」每步都在变，报告跟着换新对象，可曲线上的点没变：按点的内容（时间与权益）认，没变就不重画，
  // 否则图每 250 毫秒重设一次，十字线和用户拖动的视图都被清掉。
  const signature = report.equity.map((point) => `${point.time}:${point.equity.toFixed()}`).join(',')
  const { bars, timeLabels } = useMemo(
    () => ({ bars: equityBars(report), timeLabels: equityLabels(report, zone) }),
    // oxlint-disable-next-line react/exhaustive-deps
    [signature, report.rows.length, zone],
  )
  return (
    <>
      <ReportCards cards={overviewCards(report, floating)} />
      <section className="kc-jr-panel" aria-label="权益曲线">
        <header>
          <h4>权益曲线</h4>
          <span className="kc-jr-sub">
            {report.cash === null ? '已平净盈亏' : '初始资金 + 已平净盈亏'}（{report.currency}
            ），每平一笔一个点，横轴是第几笔
          </span>
        </header>
        {bars.length > 0 ? (
          <PerformanceChart bars={bars} mode="cumulative" label="权益曲线" timeLabels={timeLabels} />
        ) : (
          <p className="kc-jr-empty-note">还没有平仓的成交：曲线从第一笔平仓开始画。</p>
        )}
      </section>
    </>
  )
}
