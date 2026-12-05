// SPDX-License-Identifier: AGPL-3.0-only
import type { Dec, ReplayReport } from '@katanaview/ledger'
import { overviewCards, type OpenPosition } from './replay-trading-view'
import { ReportCards } from './ReportCards'
import { NavBenchmark } from './NavBenchmark'
import type { RoundsModel } from './nav-view'
import { RoundsTable } from './RoundsTable'
import { useNavSeries, type NavSource } from './use-nav-series'
import type { PanelContext } from '../kit/types'

// 概览：一行六格读数（组件卡 PerformanceReport），下面「净值对基准」（每日定版净值，含浮动）与 FIFO 回合表（#2710）。
// 一屏同名的数只有一个口径（#2716 评审）：
// - 净盈亏、胜率、盈亏比、笔数按「一笔」（空仓到空仓，交易日志同一套，#579），读数格的小字写明「按笔」；
// - 最大回撤只有一处，按定版净值（含浮动），来自 nav 那份序列，不再另画一条只含已平盈亏的权益曲线（原来那张卡并进了净值对基准）；
// - 回合数写在笔数那格的小字里，跟笔数并列；回合表头只放笔数那边没有的回合胜率、回合盈亏比、平均持有。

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
  const state = useNavSeries(ctx, nav?.source ?? null, last)
  const summary = state.series?.summary ?? null
  const latest = state.series?.points.at(-1)?.nav ?? null
  const cards = overviewCards(
    report,
    floating,
    true,
    open,
    nav
      ? {
          rounds: nav.rounds.stats.rounds,
          drawdown: summary && summary.settledDays > 0 ? summary : null,
          equity: latest,
        }
      : null,
  )
  return (
    <>
      <ReportCards cards={cards} />
      {nav && <NavBenchmark ctx={ctx} source={nav.source} nav={state} />}
      {nav && <RoundsTable ctx={ctx} model={nav.rounds} instrument={nav.source.instrument} />}
    </>
  )
}
