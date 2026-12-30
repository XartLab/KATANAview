// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { SymbolMark, symbolMenu } from '@katana-ui/react'
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { BoardMark, MiniKline } from '@katana-ui/react/cn'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, Keyboard } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Tooltip } from '../../ui/Tooltip'
import { useGridCountTexts } from '../../ui/grid-texts'
import { boardOf } from '../cn-pieces'
import { formatValue } from '../format'
import {
  formulaCards,
  formulaRows,
  lastHitDay,
  listText,
  paramsOf,
  resonance,
  scanInfo,
  sortFormulaRows,
  withFormulaParams,
  type FormulaHitRow,
  type FormulaSort,
} from '../formula-model'
import { formulaTexts } from '../formula-texts'
import type { SymbolRowActions } from '../functions'
import { rpsSheet, sheetCsv, type RpsSheetColumn } from '../rps-model'
import type { TableData } from '../table-rows'
import { cnLabelsFor } from './cn-labels'
import { useTableDensity } from './density'
import { FormulaHeader } from './FormulaHeader'
import { FormulaPoolDialog } from './FormulaPoolDialog'
import { FormulaRail } from './FormulaRail'
import { FormulaResultCards } from './FormulaResultCards'
import { FormulaWhy } from './FormulaWhy'
import '../../styles/formula-screen.css'

// 「选股公式」一格（#2733）。布局照复盘吧公式选股（84x.cn/xg，2026-12-06 看）：左栏是可搜索、分组的公式竖列表（我们多带今日命中、增减与近 20 日走势），
// 右边是选中公式的头（名字、分组、一句话口径、可展开的条件与阈值）、状态胶囊（交易日 ‹ › 步进、扫了几只、命中几只、较上一交易日；用时在扫描的悬停里）、
// 工具条（排序、表格 / 卡片、导出 CSV、策略池、键盘帮助），下面是结果。窄格（< WIDE_PX）左栏收成一个下拉。
// 文案照「易用不丑」检查单（2026-12-06）：界面能表达的不写字（快捷键放悬停与键盘帮助），不用「·」串内容，强调色只给选中态。
// 表格的密度向 TradingView 筛选器看齐（一行一只、数字等宽右对齐、细行线），比 tick-stock-panel 多了行内迷你日 K（照它的表格行内日 K）。
// 键盘照复盘吧：← → 换交易日（回放，写进联动组的交易日）、↑ ↓ 换股（同时联动品种）、Esc 收起展开的行，再按一次回到「全部」。
// 不发系统告警（M02 等 #2382 / #2399）。表是 KatanaUI 的 DataGrid（虚拟行），全部行都在表里，导出 CSV 是全部行。

/** 多宽开始画左栏。依据：推导——左栏 224 + 结果表最少要名称、日 K、标签、涨跌幅约 520，合 744。 */
const WIDE_PX = 744
/** 一行最多放几个公式标签。依据：推导——标签约 4–7 个汉字（60–100px），命中列约 200px，放得下两个；多的写「+N」。 */
const CHIPS = 2
/** 表格行内日 K 画几根。依据：配置——约一个半月，84px 宽每根约 3px，tick-stock-panel 的行内日 K 也是这个量级（screenshots/策略.png 目测约 30 根）。 */
const ROW_BARS = 30

const beijingToday = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
function nextTradingDay(date: string): string {
  let at = Date.parse(`${date}T00:00:00Z`)
  for (let step = 0; step < 20; step++) {
    at += 86_400_000
    const next = new Date(at).toISOString().slice(0, 10)
    if (isTradingDay(next, 'cn')) return next
  }
  return date
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

export function FormulaScreenView({
  hits,
  counts,
  hidden,
  watch,
  focus,
  settings,
  view,
  sort,
  date,
  onHidden,
  onWatch,
  onFocus,
  onSettings,
  onView,
  onSort,
  onDate,
  onLink,
  actions,
}: {
  hits: TableData
  counts: TableData
  hidden: readonly string[]
  watch: readonly string[]
  focus: string | null
  settings: Readonly<Record<string, Record<string, number>>>
  view: 'table' | 'cards'
  sort: FormulaSort
  /** 联动组的交易日（空是最近一个交易日）。 */
  date: string
  onHidden?: (value: string) => void
  onWatch?: (value: string) => void
  onFocus?: (value: string) => void
  onSettings?: (value: string) => void
  onView?: (value: string) => void
  onSort?: (value: string) => void
  onDate?: (value: string) => void
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
}) {
  const { t, i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale)
  const density = useTableDensity()
  const gridTexts = useGridCountTexts()
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const wide = width === null || width >= WIDE_PX
  const [poolOpen, setPoolOpen] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  // 筛的那条被从策略池里拿掉了：当没筛（不然表是空的、又看不到是哪条在筛）。
  const active = focus && !hidden.includes(focus) ? focus : null
  const cards = useMemo(
    () => formulaCards(counts.rows, { hidden, watch, settings }),
    [counts.rows, hidden, watch, settings],
  )
  const all = useMemo(() => formulaRows(hits.rows, { hidden, watch, focus: null }), [hits.rows, hidden, watch])
  const rows = useMemo(
    () => sortFormulaRows(active ? all.filter((row) => row.hits.includes(active)) : all, sort),
    [all, active, sort],
  )
  const endDate =
    all[0]?.endDate || counts.rows.map((row) => row.endDate).find((value) => typeof value === 'string') || ''
  const watchedFresh = all.filter((row) => row.watchedFresh.length > 0).length
  const resonanceCount = resonance(all)
  const { scanned, elapsedMs } = scanInfo(counts.rows)
  const activeCard = active ? cards.find((card) => card.id === active) : undefined
  const nameOf = (id: string) => formulaTexts(id).name

  const toggleExpand = (symbol: string) => {
    const next = new Set(expanded)
    if (next.has(symbol)) next.delete(symbol)
    else next.add(symbol)
    setExpanded(next)
  }
  const pick = (row: FormulaHitRow) => {
    setSelected(row.symbol)
    onLink(row.symbol)
  }
  const step = (direction: -1 | 1) => {
    if (!endDate || !onDate) return
    if (direction < 0) return onDate(previousTradingDay(endDate, 'cn'))
    // 往后只在回放时能走，走不过今天（北京时间）。
    const next = nextTradingDay(endDate)
    if (date && next <= beijingToday()) onDate(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [role="dialog"], [role="combobox"], [role="listbox"]')) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      step(event.key === 'ArrowLeft' ? -1 : 1)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (rows.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      const at = rows.findIndex((row) => row.symbol === selected)
      const next = rows[Math.min(rows.length - 1, Math.max(0, at < 0 ? 0 : at + (event.key === 'ArrowUp' ? -1 : 1)))]
      pick(next)
      root.current?.querySelector(`[data-symbol="${CSS.escape(next.symbol)}"]`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Escape') {
      if (expanded.size > 0) setExpanded(new Set())
      else if (active) onFocus?.('')
    }
  }

  const exportCsv = () => {
    const columns: RpsSheetColumn<FormulaHitRow>[] = [
      { label: t`代码`, value: (row) => row.symbol },
      { label: t`名称`, value: (row) => row.name },
      { label: t`命中的公式`, value: (row) => row.hits.map(nameOf).join(' / ') },
      { label: t`条数`, value: (row) => row.hits.length },
      { label: t`前一个交易日没命中的`, value: (row) => row.fresh.map(nameOf).join(' / ') },
      { label: t`涨跌幅（%）`, value: (row) => (row.change === null ? null : Math.round(row.change * 10_000) / 100) },
      { label: t`最新`, value: (row) => row.last },
      { label: t`量比`, value: (row) => row.volumeRatio },
      {
        label: t`近 5 日涨幅（%）`,
        value: (row) => (row.change5 === null ? null : Math.round(row.change5 * 10_000) / 100),
      },
      { label: t`连板`, value: (row) => row.streak },
      { label: t`成交额（元）`, value: (row) => row.amount },
      { label: t`日期`, value: (row) => row.endDate },
    ]
    const sheet = rpsSheet(columns, rows)
    download(sheetCsv(sheet), `formulas-${active ?? 'all'}-${String(endDate)}.csv`)
    setNotice(t`已导出 ${sheet.lines.length} 行`)
  }

  const chipsCell = (row: FormulaHitRow) => {
    // 盯着的新命中先放；多的写「+N」：行高不跟着命中条数长，全部在展开的「为什么命中」、卡片与导出里。
    // 选了一条公式时那一条每行都有，不再写，只写「同时命中」的别的公式（列头跟着改）。
    const order = row.hits
      .filter((id) => id !== active)
      .sort((a, b) => Number(row.watchedFresh.includes(b)) - Number(row.watchedFresh.includes(a)))
    const shown = order.slice(0, CHIPS)
    if (order.length === 0) return <span className="kc-fs-chips is-none">—</span>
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
  }
  const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

  /* oxlint-disable react-hooks/exhaustive-deps -- 列对象要稳定（DataGrid 的约定）：只随展开、语言、盯着的与选中的公式变 */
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
        cell: (row) => {
          const [code, venue] = row.symbol.split('.')
          return (
            <span className="kc-an-symbol kc-fs-name">
              <span className="kc-an-symbol-mark" aria-hidden="true">
                <SymbolMark symbol={code || undefined} venue={venue} name={row.name} size="sm" />
              </span>
              <span className="kc-fs-name-code">{row.code}</span>
              <span className="kc-an-symbol-name" title={`${row.name} ${row.code}`}>
                {row.name}
              </span>
              <BoardMark kind={boardOf(row.code, row.name)} labels={labels.board} />
            </span>
          )
        },
      },
      {
        id: 'kline',
        type: 'custom',
        priority: 4,
        text: () => '',
        csv: () => '',
        cell: (row) => {
          const bars = row.bars.slice(-ROW_BARS)
          return (
            <span className="kc-fs-rowk">
              <MiniKline
                candles={bars}
                frame={{
                  width: 84,
                  height: 20,
                  hitIndex: bars.length - 1,
                  label: t`${row.name} 近 ${Math.min(ROW_BARS, row.bars.length)} 根日 K，最后一根是命中那天`,
                  emptyText: '—',
                }}
              />
            </span>
          )
        },
      },
      { id: 'hits', type: 'custom', priority: 2, text: (row) => row.hits.map(nameOf).join(t`、`), cell: chipsCell },
      {
        id: 'change',
        type: 'custom',
        priority: 3,
        text: (row) => formatValue(row.change, 'percent', { signed: true }).text,
        tone: (row) => tone(row.change),
        cell: (row) => formatValue(row.change, 'percent', { signed: true }).text,
      },
      { id: 'last', type: 'number', priority: 7, value: (row) => row.last, format: { digits: 2 } },
      { id: 'volumeRatio', type: 'number', priority: 5, value: (row) => row.volumeRatio, format: { digits: 2 } },
      {
        id: 'change5',
        type: 'custom',
        priority: 6,
        text: (row) => formatValue(row.change5, 'percent', { signed: true }).text,
        tone: (row) => tone(row.change5),
        cell: (row) => formatValue(row.change5, 'percent', { signed: true }).text,
      },
      {
        id: 'streak',
        type: 'custom',
        priority: 8,
        text: (row) => (row.streak > 0 ? String(row.streak) : '—'),
        tone: (row) => (row.streak > 0 ? 'up' : 'muted'),
        cell: (row) => (row.streak > 0 ? t`${row.streak} 板` : '—'),
      },
      {
        id: 'amount',
        type: 'custom',
        priority: 9,
        text: (row) => formatValue(row.amount, 'cnAmount', { signed: false, cn: true }).text,
        cell: (row) => formatValue(row.amount, 'cnAmount', { signed: false, cn: true }).text,
      },
    ],
    [expanded, i18n.locale, watch, active],
  )
  /* oxlint-enable react-hooks/exhaustive-deps */
  const layout: GridColumnLayout[] = [
    { id: 'expand', label: '', width: 24, visible: true, fixed: true },
    { id: 'name', label: t`名称`, width: 196, visible: true, fixed: true },
    { id: 'kline', label: t`日 K`, width: 96, visible: true },
    { id: 'hits', label: active ? t`同时命中` : t`命中的公式`, width: 200, visible: true },
    { id: 'change', label: t`涨跌幅`, width: 72, visible: true, align: 'end' },
    { id: 'last', label: t`最新`, width: 64, visible: true, align: 'end' },
    { id: 'volumeRatio', label: t`量比`, width: 52, visible: true, align: 'end' },
    { id: 'change5', label: t`近 5 日`, width: 70, visible: true, align: 'end' },
    { id: 'streak', label: t`连板`, width: 48, visible: true, align: 'end' },
    { id: 'amount', label: t`成交额`, width: 76, visible: true, align: 'end' },
  ]

  const problem = hits.rows.length === 0 && counts.rows.length === 0 ? (hits.reason ?? counts.reason) : null
  if (problem)
    return (
      <p className="kc-an-table-reason is-unavailable">
        <ReasonText reason={problem} />
      </p>
    )
  const dayText = endDate || t`这一天`
  // 空的时候给下一步：近 20 个交易日里这条公式最近一次有命中的那天，点了跳过去（回放）；20 天都没有就写一句，不留一块空白。
  const lastHit = activeCard ? lastHitDay(activeCard, endDate) : null
  const empty = hits.reason ? (
    <p className="kc-an-table-reason">
      <ReasonText reason={hits.reason} />
    </p>
  ) : (
    <div className="kc-fs-empty-state" role="status">
      <p className="kc-fs-empty-title">
        {active ? t`${dayText} 没有票命中「${nameOf(active)}」` : t`${dayText} 策略池里的公式都没有命中`}
      </p>
      {activeCard &&
        (lastHit ? (
          <p className="kc-fs-empty-hint">
            <Trans>
              最近一次是 {lastHit.date}，命中 <b>{lastHit.hits}</b> 只
            </Trans>
            {onDate && (
              <Button size="sm" onClick={() => onDate(lastHit.date)}>
                {t`看 ${lastHit.date}`}
              </Button>
            )}
          </p>
        ) : (
          <p className="kc-fs-empty-hint">{t`近 ${activeCard.history.length} 个交易日都没有命中，可以在「条件与阈值」里放宽阈值`}</p>
        ))}
    </div>
  )
  return (
    <div className={`kc-fs${wide ? ' is-wide' : ''}`} ref={root} onKeyDownCapture={onKeyDown}>
      {wide && <FormulaRail cards={cards} total={all.length} focus={active} onFocus={(id) => onFocus?.(id)} />}
      <div className="kc-fs-main">
        <FormulaHeader
          title={
            wide ? undefined : (
              <Select
                label={t`选股公式`}
                value={active ?? 'all'}
                width={220}
                options={[
                  ['all', t`全部公式（${all.length} 只）`],
                  ...cards.map((card): readonly [string, string] => [
                    card.id,
                    t`${nameOf(card.id)}（${card.hits ?? '—'} 只）`,
                  ]),
                ]}
                onValue={(value) => onFocus?.(value === 'all' ? '' : value)}
              />
            )
          }
          focus={active}
          pooled={cards.length}
          values={active ? paramsOf(settings, active) : {}}
          tuned={activeCard?.tuned ?? false}
          watched={activeCard?.watched ?? false}
          onApply={onSettings ? (id, values) => onSettings(withFormulaParams(settings, id, values)) : undefined}
          onWatch={
            onWatch && active
              ? (on) => onWatch(listText(on ? [...watch, active] : watch.filter((id) => id !== active)))
              : undefined
          }
        />
        <div className="kc-fs-status" role="status">
          <span className="kc-fs-pill is-date">
            <Tooltip label={t`前一个交易日（←）`}>
              <button
                type="button"
                className="kc-fs-step"
                aria-label={t`前一个交易日`}
                disabled={!endDate || !onDate}
                onClick={() => step(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
            </Tooltip>
            <span>{t`交易日`}</span>
            <b>{endDate || '—'}</b>
            <Tooltip label={t`后一个交易日（→）`}>
              <button
                type="button"
                className="kc-fs-step"
                aria-label={t`后一个交易日`}
                disabled={!date || !onDate}
                onClick={() => step(1)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </Tooltip>
            {date && onDate && (
              <button type="button" className="kc-fs-today" onClick={() => onDate('')}>
                {t`回到最近`}
              </button>
            )}
          </span>
          <Tooltip label={elapsedMs === null ? t`扫描的只数` : t`这次算了 ${(elapsedMs / 1000).toFixed(2)} 秒`}>
            <span className="kc-fs-pill">
              <Trans>
                扫描 <b>{scanned ?? '—'}</b> 只
              </Trans>
            </span>
          </Tooltip>
          <span className="kc-fs-pill kc-fs-sum">
            <Trans>
              命中 <b>{active ? rows.length : all.length}</b> 只
            </Trans>
            {activeCard && activeCard.delta !== null && (
              <span className="kc-fs-pill-sub">
                {activeCard.delta > 0
                  ? t`较上一交易日多 ${activeCard.delta} 只`
                  : activeCard.delta < 0
                    ? t`较上一交易日少 ${-activeCard.delta} 只`
                    : t`与上一交易日持平`}
              </span>
            )}
          </span>
          {!active && (
            <span className="kc-fs-pill">
              <Trans>
                同时命中两条以上 <b>{resonanceCount}</b> 只
              </Trans>
            </span>
          )}
          {watch.length > 0 && (
            <span className="kc-fs-pill is-watch">
              <Trans>
                盯着的公式新命中 <b>{watchedFresh}</b> 只
              </Trans>
            </span>
          )}
        </div>
        <div className="kc-fs-toolbar">
          <span className="kc-fs-notice">{notice}</span>
          <Select
            label={t`排序`}
            value={sort}
            width={140}
            options={[
              ['hits', t`按命中条数`],
              ['change', t`按涨跌幅`],
              ['volumeRatio', t`按量比`],
              ['change5', t`按近 5 日涨幅`],
              ['amount', t`按成交额`],
            ]}
            onValue={(value) => onSort?.(value)}
          />
          <Segmented
            size="sm"
            label={t`结果的画法`}
            value={view}
            options={[
              ['table', t`表格`],
              ['cards', t`卡片`],
            ]}
            onValue={(value) => onView?.(value)}
          />
          <Button size="sm" onClick={exportCsv} disabled={rows.length === 0}>
            {t`导出 CSV`}
          </Button>
          <Button size="sm" onClick={() => setPoolOpen(true)} disabled={!onHidden}>
            {t`策略池`}
          </Button>
          <IconButton label={t`键盘操作`} title={t`← → 换交易日，↑ ↓ 换股并联动，Esc 收起`} className="kc-fs-keys">
            <Keyboard aria-hidden="true" />
          </IconButton>
        </div>
        <div className="kc-fs-results">
          {rows.length === 0 ? (
            empty
          ) : view === 'cards' ? (
            <FormulaResultCards rows={rows} selected={selected} watch={watch} onPick={pick} />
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
                ruled
                onOpen={pick}
                rowState={{ isOpened: (row) => row.symbol === selected }}
                rowProps={(row) => ({
                  'aria-label': t`联动到 ${row.name}`,
                  'data-symbol': row.symbol,
                  ...(row.watchedFresh.length > 0 ? { className: 'is-watched-fresh' } : {}),
                })}
                renderSubRow={(row) => <FormulaWhy row={row} watched={watch} />}
                expanded={expanded}
                onExpandedChange={(id, open) => {
                  if (open !== expanded.has(id)) toggleExpand(id)
                }}
                rowActions={(row) =>
                  symbolMenu({
                    openChart: { label: t`联动到这一行`, onSelect: () => pick(row) },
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
      </div>
      <FormulaPoolDialog
        open={poolOpen}
        onOpenChange={setPoolOpen}
        hidden={hidden}
        onHidden={(next) => onHidden?.(listText(next))}
      />
    </div>
  )
}
