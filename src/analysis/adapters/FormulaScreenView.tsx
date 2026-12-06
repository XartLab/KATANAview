// SPDX-License-Identifier: AGPL-3.0-only
import { CN_FORMULAS } from '@katanaview/market/cn-formulas'
import { SymbolMark, symbolMenu } from '@katana-ui/react'
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { BoardMark } from '@katana-ui/react/cn'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '../../ui/Button'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import { boardOf } from '../cn-pieces'
import { formatValue } from '../format'
import {
  formulaCards,
  formulaRows,
  listText,
  paramsOf,
  resonance,
  withFormulaParams,
  type FormulaHitRow,
} from '../formula-model'
import { formulaTexts } from '../formula-texts'
import type { SymbolRowActions } from '../functions'
import type { TableData } from '../table-rows'
import { cnLabelsFor } from './cn-labels'
import { useTableDensity } from './density'
import { FormulaCard } from './FormulaCard'
import { FormulaPoolDialog } from './FormulaPoolDialog'
import { FormulaSettingsDialog } from './FormulaSettingsDialog'
import { FormulaWhy } from './FormulaWhy'
import '../../styles/formula-screen.css'

// 「选股公式」一格（#2733，复盘吧 Z94 公式库 + tick-stock-panel S03 策略卡片与策略池、S09「全部」合并结果）：
// 上面是策略池里每条公式一张卡片（分组、今日命中、比上一交易日、近 20 日走势、盯着、口径与阈值），按趋势 / 波段 / 区间的次序；
// 下面是「全部」合并表：一只票一行，命中了哪几条（标签），按命中条数排（多条同时命中 = 共振在上）；点卡片筛成单条，再点或点「全部」回来；
// 点一行联动品种；行首的箭头展开「为什么命中」（每个条件的实际值与阈值）。「盯着」的公式里前一交易日没命中、今天命中的，标签上标「新」。
// 不发系统告警（M02 等 #2382 / #2399）。表是 KatanaUI 的 DataGrid（虚拟行，上千行也不卡），全部行都在表里，复制与导出是全量。

/** 一行最多放几个公式标签。依据：推导——标签约 4–7 个汉字（60–100px），命中列在半屏宽的格子里约 200px，放得下两个（最长的「60 日新高放量突破」约 100px）；取 2，多的写「+N」。 */
const CHIPS = 2

export function FormulaScreenView({
  hits,
  counts,
  hidden,
  watch,
  focus,
  settings,
  onHidden,
  onWatch,
  onFocus,
  onSettings,
  onLink,
  actions,
  onExport,
}: {
  hits: TableData
  counts: TableData
  hidden: readonly string[]
  watch: readonly string[]
  focus: string | null
  settings: Readonly<Record<string, Record<string, number>>>
  onHidden?: (value: string) => void
  onWatch?: (value: string) => void
  onFocus?: (value: string) => void
  onSettings?: (value: string) => void
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
  onExport?: (csv: string, fileName: string) => void
}) {
  const { t, i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale)
  const density = useTableDensity()
  const gridTexts = useGridCountTexts()
  const [poolOpen, setPoolOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  // 筛的那条被从策略池里拿掉了：当没筛（不然表是空的、又看不到是哪张卡片在筛）。
  const active = focus && !hidden.includes(focus) ? focus : null
  const cards = useMemo(
    () => formulaCards(counts.rows, { hidden, watch, settings }),
    [counts.rows, hidden, watch, settings],
  )
  const all = useMemo(() => formulaRows(hits.rows, { hidden, watch, focus: null }), [hits.rows, hidden, watch])
  const rows = useMemo(() => (active ? all.filter((row) => row.hits.includes(active)) : all), [all, active])
  const endDate =
    all[0]?.endDate || counts.rows.map((row) => row.endDate).find((date) => typeof date === 'string') || ''
  const watchedFresh = all.filter((row) => row.watchedFresh.length > 0).length
  const resonanceCount = resonance(all)
  const focusName = active ? formulaTexts(active).name : ''

  const toggleExpand = (symbol: string) => {
    const next = new Set(expanded)
    if (next.has(symbol)) next.delete(symbol)
    else next.add(symbol)
    setExpanded(next)
  }
  const nameOf = (id: string) => formulaTexts(id).name
  const chipsText = (row: FormulaHitRow) =>
    row.hits.map((id) => (row.fresh.includes(id) ? t`${nameOf(id)}（新）` : nameOf(id))).join(t`、`)

  /* oxlint-disable react-hooks/exhaustive-deps -- 列对象要稳定（DataGrid 的约定）：只随展开、语言、盯着的公式变 */
  const columns = useMemo(
    (): GridColumn<FormulaHitRow>[] => [
      {
        id: 'expand',
        type: 'custom',
        text: () => '',
        csv: () => '',
        cell: (row) => (
          <button
            type="button"
            className="kc-fs-expand"
            aria-expanded={expanded.has(row.symbol)}
            aria-label={t`${row.name} 为什么命中`}
            onClick={(event) => {
              event.stopPropagation()
              toggleExpand(row.symbol)
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        ),
      },
      {
        id: 'name',
        type: 'custom',
        priority: 1,
        rowHeader: true,
        text: (row) => row.name,
        csv: (row) => `${row.name} ${row.code}`,
        sort: (row) => row.symbol,
        cell: (row) => {
          const [code, venue] = row.symbol.split('.')
          return (
            <span className="kc-an-symbol kc-fs-name">
              <span className="kc-an-symbol-mark" aria-hidden="true">
                <SymbolMark symbol={code || undefined} venue={venue} name={row.name} size="sm" />
              </span>
              <span className="kc-an-symbol-name" title={`${row.name} ${row.code}`}>
                {row.name}
              </span>
              <BoardMark kind={boardOf(row.code, row.name)} labels={labels.board} />
            </span>
          )
        },
      },
      {
        id: 'hits',
        type: 'custom',
        priority: 2,
        text: chipsText,
        sort: (row) => row.hits.length,
        cell: (row) => {
          // 一行只放前 CHIPS 个标签（盯着的新命中先放），多的写「+N」：行高不跟着命中条数长，全部在展开的「为什么命中」与复制里。
          const order = [...row.hits].sort(
            (a, b) => Number(row.watchedFresh.includes(b)) - Number(row.watchedFresh.includes(a)),
          )
          const shown = order.slice(0, CHIPS)
          return (
            <span className="kc-fs-chips">
              {shown.map((id) => {
                const fresh = row.fresh.includes(id)
                const watched = watch.includes(id)
                return (
                  <span
                    key={id}
                    className={`kc-fs-chip${fresh ? ' is-fresh' : ''}${fresh && watched ? ' is-watched' : ''}`}
                    data-formula={id}
                    title={fresh ? t`${nameOf(id)}：前一个交易日没命中，今天新命中` : nameOf(id)}
                  >
                    {nameOf(id)}
                    {fresh && watched && <span className="kc-fs-fresh is-watched">{t`新`}</span>}
                  </span>
                )
              })}
              {order.length > shown.length && (
                <span
                  className="kc-fs-chip is-more"
                  title={order
                    .slice(CHIPS)
                    .map(nameOf)
                    .join(t`、`)}
                >
                  +{order.length - shown.length}
                </span>
              )}
            </span>
          )
        },
      },
      {
        id: 'count',
        type: 'number',
        // 窄格先收「条数」（标签与「+N」已经看得出几条），留涨跌幅。
        priority: 4,
        value: (row) => row.hits.length,
        format: { digits: 0 },
      },
      {
        id: 'change',
        type: 'custom',
        priority: 3,
        text: (row) => formatValue(row.change, 'percent', { signed: true }).text,
        sort: (row) => row.change ?? undefined,
        tone: (row) => (row.change === null || row.change === 0 ? undefined : row.change > 0 ? 'up' : 'down'),
        cell: (row) => formatValue(row.change, 'percent', { signed: true }).text,
      },
      {
        id: 'last',
        type: 'number',
        priority: 5,
        value: (row) => row.last,
        format: { digits: 2 },
      },
    ],
    [expanded, i18n.locale, watch],
  )
  /* oxlint-enable react-hooks/exhaustive-deps */
  const layout: GridColumnLayout[] = [
    { id: 'expand', label: '', width: 26, visible: true, fixed: true },
    { id: 'name', label: t`名称`, width: 124, visible: true, fixed: true },
    { id: 'hits', label: t`命中的公式`, width: 200, visible: true },
    { id: 'count', label: t`条数`, width: 44, visible: true, align: 'end' },
    { id: 'change', label: t`涨跌幅`, width: 70, visible: true, align: 'end' },
    { id: 'last', label: t`最新`, width: 64, visible: true, align: 'end' },
  ]

  const problem = hits.rows.length === 0 && counts.rows.length === 0 ? (hits.reason ?? counts.reason) : null
  if (problem)
    return (
      <p className="kc-an-table-reason is-unavailable">
        <ReasonText reason={problem} />
      </p>
    )
  const shownTotal = CN_FORMULAS.length - hidden.length
  return (
    <div className="kc-fs">
      <div className="kc-fs-bar">
        <button type="button" className="kc-fs-all" aria-pressed={active === null} onClick={() => onFocus?.('')}>
          {t`全部`}
        </button>
        <Button size="sm" onClick={() => setPoolOpen(true)} disabled={!onHidden}>
          {t`策略池 ${shownTotal}/${CN_FORMULAS.length}`}
        </Button>
        <span className="kc-fs-sum" role="status">
          {active ? (
            <Trans>
              「{focusName}」命中 <b>{rows.length}</b> 只
            </Trans>
          ) : (
            <>
              <Trans>
                命中 <b>{all.length}</b> 只 · 两条以上同时命中 <b>{resonanceCount}</b>
              </Trans>
              {watch.length > 0 && (
                <Trans>
                  {' '}
                  · 盯着的新命中 <b>{watchedFresh}</b>
                </Trans>
              )}
            </>
          )}
        </span>
        <span className="kc-fs-date">{endDate && t`截至 ${String(endDate)} 收盘`}</span>
      </div>
      <div className="kc-fs-cards" role="group" aria-label={t`公式卡片`}>
        {cards.length === 0 && <p className="kc-fs-empty">{t`策略池里一条公式都没勾：点「策略池」挑几条`}</p>}
        {/* 一张网格按公式库次序（趋势、波段、区间）排，分组写在每张卡片上：分组各起一行会多出两三行半空的卡片位，挤掉合并表的高。 */}
        <div className="kc-fs-grid">
          {cards.map((card) => (
            <FormulaCard
              key={card.id}
              card={card}
              focused={active === card.id}
              onFocus={() => onFocus?.(active === card.id ? '' : card.id)}
              onWatch={(on) => onWatch?.(listText(on ? [...watch, card.id] : watch.filter((id) => id !== card.id)))}
              onSettings={() => setEditing(card.id)}
            />
          ))}
        </div>
      </div>
      <div className="kc-fs-table">
        {rows.length === 0 ? (
          <p className="kc-an-table-reason">
            {hits.reason ? (
              <ReasonText reason={hits.reason} />
            ) : active ? (
              t`今天没有票命中「${nameOf(active)}」（日线不够根数的票判不了，不算在内）`
            ) : (
              t`今天策略池里的公式都没有命中`
            )}
          </p>
        ) : (
          <DataGridHostProvider value={{ texts: gridTexts }}>
            <DataGrid<FormulaHitRow>
              columns={columns}
              layout={layout}
              rows={rows}
              rowId={(row) => row.symbol}
              label={active ? t`命中「${nameOf(active)}」的票` : t`选股公式合并结果`}
              presorted
              stretch
              density={density}
              collapseColumns
              onOpen={(row) => onLink(row.symbol)}
              rowProps={(row) => ({
                'aria-label': t`联动到 ${row.name}`,
                ...(row.watchedFresh.length > 0 ? { className: 'is-watched-fresh' } : {}),
              })}
              renderSubRow={(row) => <FormulaWhy row={row} watched={watch} />}
              expanded={expanded}
              onExpandedChange={(id, open) => {
                if (open !== expanded.has(id)) toggleExpand(id)
              }}
              exportName={`formulas-${String(endDate)}`}
              onExport={onExport}
              rowActions={(row) =>
                symbolMenu({
                  openChart: { label: t`联动到这一行`, onSelect: () => onLink(row.symbol) },
                  ...(actions?.addToWatchlist
                    ? {
                        addToWatchlist: {
                          label: t`加入自选「${actions.addToWatchlist.list}」`,
                          onSelect: () => actions.addToWatchlist!.run(row.symbol),
                        },
                      }
                    : {}),
                  copyCode: {
                    label: t`复制代码`,
                    onSelect: () => void navigator.clipboard?.writeText(row.symbol),
                  },
                })
              }
              classNames={{ root: 'kc-an-grid' }}
            />
          </DataGridHostProvider>
        )}
      </div>
      <FormulaPoolDialog
        open={poolOpen}
        onOpenChange={setPoolOpen}
        hidden={hidden}
        onHidden={(next) => onHidden?.(listText(next))}
      />
      <FormulaSettingsDialog
        id={editing}
        values={editing ? paramsOf(settings, editing) : {}}
        onClose={() => setEditing(null)}
        onApply={(id, values) => onSettings?.(withFormulaParams(settings, id, values))}
      />
    </div>
  )
}
