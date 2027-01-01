// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Download, Plus, X } from 'lucide-react'
import { useMemo, useState, useSyncExternalStore } from 'react'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { usePanelRefresh } from '../../connections/service/use-refresh-settings'
import { useServiceSources } from '../../connections/sources/data-sources'
import { sourcesArriving, subscribeSourcesArriving } from '../../connections/sources/service-feeds'
import { knownDataset } from '../../connections/sources/sources'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { DataTable, type DataColumn } from '../kit/table/DataTable'
import { tableCsv } from '@katana-ui/react/blocks'
import { downloadText } from '../kit/download'
import { MAX_COMPARE } from '../kit/compare-link'
import { usePanelHost } from '../kit/host'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import {
  cellText,
  conditionText,
  csvCell,
  csvHeader,
  filterRows,
  parseConditions,
  SCREENER_DATASET,
  SCREENER_FIELDS,
  sortRows,
} from './screener-model'
import { refreshInterval } from './screener-menus'
import { useTickers } from './use-tickers'
import { watchlistName } from '../kit/symbol/watchlist-name'

// 筛选器（#705）：标准数据集 crypto.tickers 的全市场行情，按筛选条过滤、按表头排，结果能导出 CSV、送进自选。
// 上面一条是筛选条（照 TradingView 的 Filter panel：条件是一枚枚标签，点开改，× 删，「重置」清空）；右边是结果数、数据时刻与导出、送进自选。
// 表是数据表（DataTable）：列的显隐、宽度、顺序在面板的列配置里，排序在设置 sort；行的次序由这里排好（sortRows），表格与导出同一个次序。
// 点一行（回车）同一联动组换到那个品种；选几行右键「加到自选」。

const columns: DataColumn<DatasetRow>[] = SCREENER_FIELDS.map((field) => ({
  id: field.id,
  kind: field.kind,
  text: (row) => cellText(field.id, row[field.id]).text,
  // 表格的「导出 CSV」与顶栏的导出按钮同一份：原始数值、表头带单位
  csv: (row) => csvCell(field.id, row),
  csvHeader: () => csvHeader(field.id),
  tone: (row) => cellText(field.id, row[field.id]).tone,
}))

export function ScreenerBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const service = useServiceSources()
  const auto = usePanelRefresh('screener')
  const refreshMs = refreshInterval(ctx.settings.refresh, auto)
  const tickers = useTickers(connections, choices, refreshMs, service)
  const conditions = useMemo(() => parseConditions(ctx.settings.conditions), [ctx.settings.conditions])
  const sort = typeof ctx.settings.sort === 'string' ? ctx.settings.sort : ''
  const rows = useMemo(
    () => sortRows(filterRows(tickers.table?.rows ?? [], conditions), sort),
    [tickers.table, conditions, sort],
  )
  const arriving = useSyncExternalStore(subscribeSourcesArriving, sourcesArriving, sourcesArriving)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)

  // 清单还在路上时不先说「没有连接」：几百毫秒后来了又改口。
  if (tickers.source === null && arriving) return <PanelState tag={t`加载中`} title={t`正在取全市场行情`} />
  if (tickers.source === null) {
    const known = knownDataset(SCREENER_DATASET)
    return (
      <PanelState
        title={t`没有连接提供加密全市场行情`}
        actions={
          <Button onClick={() => ctx.openDialog({ type: 'connections' })}>
            {t({ message: '连接…', context: 'button' })}
          </Button>
        }
      >
        <p>
          {known
            ? t`筛选器要的数据集 ${SCREENER_DATASET} 由「${known.source}」提供，在连接窗里打开它。`
            : t`在连接窗里打开一个提供 ${SCREENER_DATASET} 的连接（币安）。`}
        </p>
      </PanelState>
    )
  }
  if (!tickers.table) {
    return tickers.error ? (
      <PanelState title={t`全市场行情没取到`}>
        <p>{tickers.error}</p>
      </PanelState>
    ) : (
      <PanelState tag={t`加载中`} title={t`正在取全市场行情`} />
    )
  }

  const table = tickers.table
  const setConditions = (next: readonly unknown[]) =>
    ctx.dispatch({ type: 'set', key: 'conditions', value: JSON.stringify(next) })
  const send = (list: string, symbols: string[]) => {
    const result = host.watchlistAction({ type: 'add', list, symbols })
    const found = lists.find((item) => item.id === list)
    const name = found ? watchlistName(found) : ''
    setNote(
      result.ok
        ? { text: result.message ?? t`${symbols.length} 个品种送进了「${name}」`, bad: false }
        : { text: result.message, bad: true },
    )
  }
  const listEntries = (symbols: () => string[]): MenuEntry[] =>
    lists.map((list) => ({ type: 'item', label: watchlistName(list), onSelect: () => send(list.id, symbols()) }))
  const exportCsv = () => {
    const visible = resolveColumns(ctx.spec.columns, ctx.instance.config.columns).filter((column) => column.visible)
    const text = tableCsv(
      visible.map((column) => csvHeader(column.id)),
      rows.map((row) => visible.map((column) => csvCell(column.id, row))),
    )
    downloadText(text, 'crypto-screener.csv')
  }
  const symbolsOf = (list: readonly DatasetRow[]) =>
    list.flatMap((row) => (typeof row.symbol === 'string' ? [row.symbol] : []))

  return (
    <div className="kc-scr">
      <div className="kc-scr-bar" role="toolbar" aria-label={t`筛选条`}>
        {conditions.map((condition, index) => (
          <span key={`${index}-${condition.field}`} className="kc-scr-chip">
            <button
              type="button"
              className="kc-scr-chip-text"
              title={t`改这个条件`}
              onClick={() => ctx.openPanelDialog('condition', { index })}
            >
              {conditionText(condition)}
            </button>
            <button
              type="button"
              className="kc-scr-chip-x"
              aria-label={t`删掉条件 ${conditionText(condition)}`}
              onClick={() => setConditions(conditions.filter((_, at) => at !== index))}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
        <Button size="sm" onClick={() => ctx.openPanelDialog('condition')}>
          <Plus size={12} aria-hidden="true" />
          {t`条件`}
        </Button>
        <Button size="sm" variant="link" disabled={conditions.length === 0} onClick={() => setConditions([])}>
          {t`重置`}
        </Button>
        <span className="kc-scr-count" role="status">
          {t`${rows.length} / ${table.rows.length} 个品种`}
        </span>
        <span className="kc-scr-spacer" />
        <Button size="sm" disabled={rows.length === 0} onClick={exportCsv} title={t`把筛出来的结果导出成 CSV`}>
          <Download size={12} aria-hidden="true" />
          {t`导出 CSV`}
        </Button>
        <DropdownTool
          className="kc-tool-text"
          title={t`把筛出来的结果全部送进自选`}
          label={
            <>
              {t`送进自选`}
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          entries={rows.length ? listEntries(() => symbolsOf(rows)) : []}
        />
      </div>
      <p className={`kc-scr-meta${tickers.error || table.source.fallback ? ' is-warn' : ''}`}>
        {t`数据时刻 ${formatTime(table.asOf)} · ${table.source.provider}`}
        {table.source.fallback && ` · ${table.source.difference}`}
        {tickers.error && ` · ${t`这次没取到，显示的是上一次的：${tickers.error}`}`}
        {note && <span className={note.bad ? 'is-bad' : undefined}>{` · ${note.text}`}</span>}
      </p>
      <DataTable
        ctx={ctx}
        columns={columns}
        rows={rows}
        rowId={(row) => String(row.symbol)}
        label={t`筛选结果`}
        exportName="crypto-screener"
        presorted
        isOpened={(row) => row.symbol === ctx.instance.symbol}
        onOpen={(row) => {
          if (typeof row.symbol === 'string') {
            const result = openSymbolOnChart(ctx, host, row.symbol)
            if (!result.ok) setNote({ text: result.message, bad: true })
          }
        }}
        menu={(picked) => [
          { type: 'submenu', label: t`加到自选`, entries: listEntries(() => symbolsOf(picked)) },
          // 多股对比（复盘吧 Z97，#3005）：选中的几只新开一页，每只一对日 K + 分时；多选两只以上才能点。
          {
            type: 'item',
            label: t`多股对比`,
            hint:
              picked.length < 2 ? t`先多选几只` : picked.length > MAX_COMPARE ? t`只取前 ${MAX_COMPARE} 只` : undefined,
            disabled: picked.length < 2,
            onSelect: () => {
              const result = host.openCompare(symbolsOf(picked))
              if (!result.ok) setNote({ text: result.message, bad: true })
              else if (result.message) setNote({ text: result.message, bad: false })
            },
          },
        ]}
        extrasFirst
      />
    </div>
  )
}
