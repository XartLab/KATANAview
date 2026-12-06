// SPDX-License-Identifier: AGPL-3.0-only
import type { Dec, FillIn, ReplayReport, Round } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { overviewCards, type OpenPosition } from './replay-trading-view'
import { ReportCards } from './ReportCards'
import { NavBenchmark } from '../ledger-tables/NavBenchmark'
import { roundsModel, tradingDayOf } from '../ledger-tables/nav-view'
import { RoundsTable } from '../ledger-tables/RoundsTable'
import { useReplayZone } from './replay-zone'
import { useNavSeries, type NavSource } from './use-nav-series'
import type { PanelContext } from '../kit/types'

// 概览：一行六格读数（组件卡 PerformanceReport），下面「净值对基准」（每日定版净值，含浮动）与 FIFO 回合表（#2710、#2728）。
// 一屏同名的数只有一个口径（#2716 评审）：
// - 净盈亏、胜率、盈亏比、笔数按「一笔」（空仓到空仓，交易日志同一套，#579），读数格的小字写明「按笔」；
// - 最大回撤只有一处，按定版净值（含浮动），来自 nav 那份序列，写在读数格里（净值那块的读数行不再写一遍）；
// - 回合数写在笔数那格的小字里，跟笔数并列；回合表头只放笔数那边没有的回合胜率、盈亏比、期望、最大连亏、平均持有。
// 回合表点一行，净值图的标注轨上框出它的持仓区间（选中状态在这一层，两块共用）。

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
  nav: { source: NavSource; batches: FillIn[] } | null
  /** 回放到的最新价（净值的未定版估算点用）。 */
  last: string | null
  report: ReplayReport
  floating: Dec | null
  open: OpenPosition | null
}) {
  const { t } = useLingui()
  const { state, bars } = useNavSeries(ctx, nav?.source ?? null, last)
  const zone = useReplayZone(report.meta.instrument)
  const [selected, setSelected] = useState<Round | null>(null)
  const rounds = useMemo(
    () =>
      nav
        ? roundsModel([
            {
              instrument: nav.source.instrument,
              spec: nav.source.spec,
              fills: nav.batches,
              dayOf: (time) => tradingDayOf(time, nav.source.instrument),
              bars,
            },
          ])
        : null,
    [nav, bars],
  )
  const summary = state.series?.summary ?? null
  const latest = state.series?.points.at(-1)?.nav ?? null
  const cards = overviewCards(
    report,
    floating,
    true,
    open,
    nav && rounds
      ? {
          rounds: rounds.counts.rounds,
          drawdown: summary && summary.settledDays > 0 ? summary : null,
          equity: latest,
        }
      : null,
  )
  const foreign = state.series?.points.some((point) => point.foreign.length > 0)
    ? (rounds?.rounds[0]?.currency ?? null)
    : null
  return (
    <>
      <ReportCards cards={cards} />
      {nav && (
        <NavBenchmark
          ctx={ctx}
          nav={state}
          currency={nav.source.currency}
          cash={nav.source.cash}
          start={nav.source.start}
          zone={zone}
          lastLabel={t`回放最新价`}
          selected={selected}
          full={false}
          foreign={foreign}
        />
      )}
      {nav && rounds && (
        <RoundsTable
          ctx={ctx}
          model={rounds}
          zone={zone}
          multi={false}
          selected={selected?.id ?? null}
          onSelect={setSelected}
          footnote={t`回合按先进先出批次切；上面的笔数按空仓到空仓算一笔`}
        />
      )}
    </>
  )
}
