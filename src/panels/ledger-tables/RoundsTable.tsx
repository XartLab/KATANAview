// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { tableCsv } from '@katana-ui/react/blocks'
import { Download } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/table/DataTable'
import { downloadText } from '../kit/download'
import { parseSort } from '../kit/table/data-table-model'
import type { PanelContext } from '../kit/types'
import { formatSignedMoney, type Round } from '@katanaview/ledger'
import type { DisplayZone } from '../../time/zone'
import '../../styles/nav-rounds.css'
import { formatPercent, formatRatio } from './journal-view'
import { useInstrumentPlaces } from './use-ledger'
import { fitColumns, ROUND_SORT, roundRows, type RoundsModel } from './nav-view'
import { roundColumnSpecs, roundColumns } from './round-columns'

// 「回合」（#2710、#2728，TSP P10）：FIFO 配对的开平回合，一行一个，表头点了排序（排序存面板设置 sortRounds，改动走 ctx.dispatch）；
// 点一行：展开它的开仓批次与平仓成交，并在上面的净值图的标注轨上框出它的持仓区间（选中与展开只是这一眼的状态，不存）。
// 表头一行汇总：回合胜率、回合平均盈亏比、期望、最大连亏、平均持有天数（名字带「回合」，跟按笔算的胜率、盈亏比分开）。
// 窄了按宽度整列收起（fitColumns），表下写收了哪几列；「导出」按钮导全部列。回放交易的概览与交易日志的「净值」页共用。

const COLUMN_IDS = roundColumnSpecs.map((spec) => spec.id)

export function RoundsTable({
  ctx,
  model,
  zone,
  multi,
  nameOf,
  selected,
  onSelect,
  footnote,
}: {
  ctx: PanelContext
  model: RoundsModel
  zone: DisplayZone
  /** 账户做过不止一个品种：表里放「品种」一列。 */
  multi: boolean
  nameOf?: (instrument: string) => string
  /** 点中的回合（id）；在净值图上框出它。 */
  selected: string | null
  onSelect: (round: Round | null) => void
  /** 表下第一行的口径说明（跟同一屏别的切法的关系）。 */
  footnote: string
}) {
  const { t } = useLingui()
  const placesOf = useInstrumentPlaces()
  const columns = useMemo(
    () => roundColumns(zone, placesOf, model.excursions, nameOf),
    [zone, placesOf, model.excursions, nameOf],
  )
  // 多品种的账户：「品种」排在平仓后面（窄格里按宽度收列时不先收它）；单品种不放这一列
  const specs = useMemo(() => {
    if (!multi) return roundColumnSpecs.filter((spec) => spec.id !== 'rdSym')
    const sym = roundColumnSpecs.find((spec) => spec.id === 'rdSym')!
    const rest = roundColumnSpecs.filter((spec) => spec.id !== 'rdSym')
    return [rest[0], sym, ...rest.slice(1)]
  }, [multi])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const sortText = parseSort(ctx.settings.sortRounds, COLUMN_IDS) ? String(ctx.settings.sortRounds) : ROUND_SORT
  const rows = useMemo(
    () => roundRows(model.rounds, parseSort(sortText, COLUMN_IDS), open, model.excursions),
    [model.rounds, model.excursions, sortText, open],
  )
  const [width, setWidth] = useState<number | null>(null)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!box) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box)
    return () => observer.disconnect()
  }, [box])
  // 12px 留给竖向滚动条与表格的边（2026-12-06 在浏览器里量的：超过 12 行出滚动条，约 8px）
  const fit = width === null ? { shown: specs, hidden: [] } : fitColumns(specs, width - 12)
  const stats = model.counts
  const exportAll = () =>
    downloadText(
      tableCsv(
        specs.map((spec) => textOf(spec.label)),
        roundRows(model.rounds, parseSort(sortText, COLUMN_IDS), new Set(), model.excursions).map((row) =>
          specs.map((spec) => columns.find((column) => column.id === spec.id)?.text(row) ?? ''),
        ),
      ),
      'rounds.csv',
    )
  const foot = [
    model.unmatched > 0 ? t`另有 ${model.unmatched} 段平仓缺开仓数据（平的比持仓多），不算回合` : null,
    fit.hidden.length > 0
      ? t`窄了收起 ${fit.hidden.length} 列：${fit.hidden.map((spec) => textOf(spec.label)).join(' / ')}`
      : null,
  ].filter((part) => part !== null)
  // 点一行：没展开的展开并选中（图上框出持仓区间）；展开着的收起，它若是选中的那个就取消选中
  const toggle = (round: Round) => {
    const next = new Set(open)
    if (next.has(round.id)) {
      next.delete(round.id)
      if (selected === round.id) onSelect(null)
    } else {
      next.add(round.id)
      onSelect(round)
    }
    setOpen(next)
  }
  return (
    <section className="kc-jr-panel kc-rounds" aria-label={t`回合`}>
      <header>
        <h4
          title={t({
            message:
              '先进先出配对：一次平仓吃掉一个开仓批次的一段算一个回合，部分平仓拆成几段，反手拆成平旧与开新两段；净盈亏含分到的佣金与印花税。点一行看它的批次消耗，并在净值图上框出持仓区间',
            context: 'tooltip',
          })}
        >
          {t`回合`}
        </h4>
        {stats.rounds > 0 && (
          <dl className="kc-nav-facts is-inline">
            <div>
              <dt>{t`回合胜率`}</dt>
              <dd
                title={t({
                  message: `${stats.wins} 盈 / ${stats.losses} 亏 / ${stats.breakeven} 平`,
                  context: 'tooltip',
                })}
              >
                {formatPercent(stats.winRate)}
              </dd>
            </div>
            {/* 盈亏比、期望按盈亏币种各算一份（不同币种不相加）；只有一种币种时只有一份、不写币种名 */}
            {model.byCurrency.map(({ currency, stats: money }) => {
              const tag = model.byCurrency.length > 1 ? t`（${currency}）` : ''
              return (
                <Fragment key={currency}>
                  <div>
                    <dt>{t`回合盈亏比${tag}`}</dt>
                    <dd title={t({ message: '平均盈利 ÷ 平均亏损的绝对值；没有亏损回合时没有', context: 'tooltip' })}>
                      {formatRatio(money.payoffRatio)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t`期望${tag}`}</dt>
                    <dd
                      className={money.expectancy?.gt(0) ? 'is-up' : money.expectancy?.lt(0) ? 'is-down' : undefined}
                      title={t({
                        message: `这一币种每个回合平均的净盈亏（净盈亏合计 ÷ ${money.rounds} 个回合）`,
                        context: 'tooltip',
                      })}
                    >
                      {money.expectancy === null ? '—' : formatSignedMoney(money.expectancy, currency)}
                    </dd>
                  </div>
                </Fragment>
              )
            })}
            <div>
              <dt>{t`最大连亏`}</dt>
              <dd title={t({ message: '按平仓先后，连着亏的回合最多几个（平局断开）', context: 'tooltip' })}>
                {stats.maxLossStreak}
              </dd>
            </div>
            <div>
              <dt>{t`平均持有`}</dt>
              <dd>{stats.avgHoldDays === null ? '—' : t`${stats.avgHoldDays.toFixed(1)} 天`}</dd>
            </div>
          </dl>
        )}
        {stats.rounds > 0 && (
          <Button
            size="sm"
            title={t({ message: '导出全部回合为 CSV（全部列，不管表里收起了几列）', context: 'tooltip' })}
            onClick={exportAll}
          >
            <Download />
            {t`导出`}
          </Button>
        )}
      </header>
      {stats.rounds > 0 && (
        // 回合与上面「笔数」是两种切法，写明，免得 3 个回合、0 笔被读成对不上
        <p className="kc-nav-notes">{footnote}</p>
      )}
      {stats.rounds === 0 ? (
        <p className="kc-jr-empty-note">{t`还没有平仓：开仓以后平掉一部分或全部，就有回合。`}</p>
      ) : (
        // 表高跟着行数走（最多 12 行再滚），不留一大片空白；24px 是表格行高、34px 是表头加边、28px 是表下一行说明（2026-12-06 在 1600 宽的窗口里量的）
        <div
          ref={setBox}
          className="kc-rounds-table"
          style={{ height: Math.min(12, rows.length) * 24 + 34 + (foot.length > 0 ? 28 : 0) }}
        >
          <DataTable
            ctx={ctx}
            columns={columns}
            columnSpecs={fit.shown}
            isOpened={(row) => row.kind === 'round' && row.round.id === selected}
            sortKey="sortRounds"
            defaultSort={ROUND_SORT}
            rows={rows}
            rowId={(row) => row.id}
            label={t`回合`}
            exportName="rounds"
            presorted
            rowTree={(row) => (row.kind === 'round' ? { level: 1, expanded: row.expanded } : { level: 2 })}
            onOpen={(row) => toggle(row.round)}
            rowClass={(row) => (row.kind === 'round' ? undefined : 'is-detail')}
            foot={foot.length > 0 ? foot.join(' · ') : undefined}
          />
        </div>
      )}
    </section>
  )
}
