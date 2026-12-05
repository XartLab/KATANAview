// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { DataTable } from '../kit/DataTable'
import { parseSort } from '../kit/data-table-model'
import type { PanelContext } from '../kit/types'
import { formatPercent, formatRatio } from '../ledger-tables/journal-view'
import { useInstrumentPlaces } from '../ledger-tables/use-ledger'
import { ROUND_SORT, roundRows, type RoundsModel } from './nav-view'
import { roundColumnSpecs, roundColumns } from './round-columns'
import { useReplayZone } from './replay-zone'

// 概览的「回合」（#2710，TSP P10）：FIFO 配对的开平回合，一行一个，表头点了排序（排序存面板设置 sortRounds，改动走 ctx.dispatch）；
// 点一行展开它的开仓批次与平仓成交（展开只是这一眼的状态，不存）。上面一行汇总：回合数、胜率、平均盈亏比、平均持有天数。

const COLUMN_IDS = roundColumnSpecs.map((spec) => spec.id)

export function RoundsTable({ ctx, model, instrument }: { ctx: PanelContext; model: RoundsModel; instrument: string }) {
  const { t } = useLingui()
  const zone = useReplayZone(instrument)
  const places = useInstrumentPlaces()(instrument)
  const columns = useMemo(() => roundColumns(zone, places), [zone, places])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const sortText = parseSort(ctx.settings.sortRounds, COLUMN_IDS) ? String(ctx.settings.sortRounds) : ROUND_SORT
  const rows = useMemo(
    () => roundRows(model.rounds, parseSort(sortText, COLUMN_IDS), open),
    [model.rounds, sortText, open],
  )
  const { stats } = model
  const toggle = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }
  return (
    <section className="kc-jr-panel kc-rt-rounds" aria-label={t`回合`}>
      <header>
        <h4
          title={t({
            message:
              '先进先出配对：一次平仓吃掉一个开仓批次的一段算一个回合，部分平仓拆成几段；净盈亏含分到的佣金与印花税。点一行看它的批次消耗',
            context: 'tooltip',
          })}
        >
          {t`回合`}
        </h4>
        {stats.rounds > 0 && (
          <dl className="kc-rt-nav-facts is-inline">
            <div>
              <dt>{t`回合数`}</dt>
              <dd>{stats.rounds}</dd>
            </div>
            <div>
              <dt>{t`胜率`}</dt>
              <dd
                title={t({
                  message: `${stats.wins} 盈 / ${stats.losses} 亏 / ${stats.breakeven} 平`,
                  context: 'tooltip',
                })}
              >
                {formatPercent(stats.winRate)}
              </dd>
            </div>
            <div>
              <dt>{t`平均盈亏比`}</dt>
              <dd title={t({ message: '平均盈利 ÷ 平均亏损的绝对值；没有亏损回合时没有', context: 'tooltip' })}>
                {formatRatio(stats.payoffRatio)}
              </dd>
            </div>
            <div>
              <dt>{t`平均持有`}</dt>
              <dd>{stats.avgHoldDays === null ? '—' : t`${stats.avgHoldDays.toFixed(1)} 天`}</dd>
            </div>
          </dl>
        )}
      </header>
      {stats.rounds === 0 ? (
        <p className="kc-jr-empty-note">{t`还没有平仓：开仓以后平掉一部分或全部，就有回合。`}</p>
      ) : (
        // 表高跟着行数走（最多 12 行再滚），不留一大片空白；24px 是表格行高、34px 是表头加边、28px 是表下一行说明（2026-12-06 在 1600 宽的窗口里量的）
        <div className="kc-rt-rounds-table" style={{ height: Math.min(12, rows.length) * 24 + 34 + 28 }}>
          <DataTable
            ctx={ctx}
            columns={columns}
            columnSpecs={roundColumnSpecs}
            sortKey="sortRounds"
            defaultSort={ROUND_SORT}
            rows={rows}
            rowId={(row) => row.id}
            label={t`回合`}
            exportName="replay-rounds"
            presorted
            rowTree={(row) => (row.kind === 'round' ? { level: 1, expanded: row.expanded } : { level: 2 })}
            onOpen={(row) => toggle(row.round.id)}
            rowClass={(row) => (row.kind === 'round' ? undefined : 'is-detail')}
            foot={
              // 回合与上面「笔数」是两种切法，写明，免得 3 个回合、0 笔被读成对不上
              model.unmatched > 0
                ? t`回合按先进先出批次切；上面的笔数按空仓到空仓算一笔。另有 ${model.unmatched} 段平仓缺开仓数据（平的比持仓多），不算回合`
                : t`回合按先进先出批次切；上面的笔数按空仓到空仓算一笔`
            }
          />
        </div>
      )}
    </section>
  )
}
