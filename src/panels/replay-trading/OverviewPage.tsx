// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { formatMoneyAmount, type Dec, type ReplayReport } from '@katanaview/ledger'
import { EquityCurve } from '../kit/EquityCurve'
import { equityCurve, overviewCards, type OpenPosition } from './replay-trading-view'
import { useReplayZone } from './replay-zone'
import { ReportCards } from './ReportCards'
import { NavBenchmark, type NavSource } from './NavBenchmark'
import type { RoundsModel } from './nav-view'
import { RoundsTable } from './RoundsTable'
import type { PanelContext } from '../kit/types'

// 概览：一行六格读数（组件卡 PerformanceReport）加权益曲线与镜像回撤（组件卡 EquityCurve）。
// 曲线只含已平盈亏（跟交易日志同口径，台账没有行情）；浮动盈亏写在权益那格的小字里，读 Gateway 的持仓。
// 下面两块（#2710）：每日定版净值对基准（按日收盘，含浮动）与 FIFO 回合表。

export function OverviewPage({
  ctx,
  nav,
  last,
  report,
  floating,
  open,
}: {
  ctx: PanelContext
  /** 净值与回合的输入；台账里没有这个品种的规格时是 null（不画这两块）。 */
  nav: { source: NavSource; rounds: RoundsModel } | null
  /** 回放到的最新价（净值的未定版估算点用）。 */
  last: string | null
  report: ReplayReport
  floating: Dec | null
  open: OpenPosition | null
}) {
  const { t } = useLingui()
  const zone = useReplayZone(report.meta.instrument)
  // 回放放着时账户的「记到哪一刻」每步都在变，报告跟着换新对象，可曲线上的点没变：按点的内容（时间与权益）认，没变就不重算，
  // 否则每 250 毫秒换一份点，提示窗跟着闪。
  const signature = report.equity.map((point) => `${point.time}:${point.equity.toFixed()}`).join(',')
  const points = useMemo(
    () => equityCurve(report, zone),
    // oxlint-disable-next-line react/exhaustive-deps
    [signature, report.rows.length, zone],
  )
  const currency = report.currency
  return (
    <>
      <ReportCards cards={overviewCards(report, floating, true, open)} />
      <section className="kc-jr-panel" aria-label={t`权益曲线`}>
        {points.length > 0 ? (
          <EquityCurve
            points={points}
            title={t`权益曲线`}
            hint={
              report.cash === null
                ? t({ message: `已平净盈亏（${currency}），每平一笔一个点，横轴是回放时间`, context: 'tooltip' })
                : t({
                    message: `初始资金 + 已平净盈亏（${currency}），每平一笔一个点，横轴是回放时间`,
                    context: 'tooltip',
                  })
            }
            name={report.cash === null ? t`净盈亏` : t`权益`}
            axis={(value) => formatMoneyAmount(String(value), currency)}
            label={t`权益曲线与回撤`}
            zone={zone}
          />
        ) : (
          <>
            <h4>{t`权益曲线`}</h4>
            <p className="kc-jr-empty-note">{t`还没有平仓的成交：曲线从第一笔平仓开始画。`}</p>
          </>
        )}
      </section>
      {nav && <NavBenchmark ctx={ctx} source={nav.source} last={last} />}
      {nav && <RoundsTable ctx={ctx} model={nav.rounds} instrument={nav.source.instrument} />}
    </>
  )
}
