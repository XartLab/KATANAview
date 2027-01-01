// SPDX-License-Identifier: AGPL-3.0-only
import { useThemeRevision } from '../../styles/appearance'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@katana-ui/react'
import { pricePrecision } from '@katanaview/market/rules'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { formatFileStamp, formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { zoneLabel, zoneShort, type DisplayZone } from '../../time/zone'
import { Button } from '../../ui/Button'
import { canvasFont } from '../kit/paint/canvas-font'
import { textOf } from '../../i18n/text'
import { resolveColumns } from '../kit/config'
import { priceDecimals, resolveGrouping } from '../kit/toolbar/grouping'
import { downloadText } from '../kit/download'
import { MenuEntries } from '../kit/toolbar/MenuEntries'
import type { PaintHandle } from '../kit/paint/paint-client'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelErrorState } from '../kit/PanelErrorState'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import { tableAppearance, tableStyle } from '../kit/table/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { sameUnitHint, unitName, volumeHeader, type UnitSymbols } from '../kit/market/volume-unit'
import { layoutPriceColumns, readAllPricesPalette } from './all-prices-draw'
import { PERIODS, SORT_KEYS, nextSort, type PricePeriod, type SortKey, type SortOrder } from './all-prices-model'
import {
  ALL_PRICES_EXPORT,
  ALL_PRICES_PAINTER,
  ALL_PRICES_RETRY,
  type AllPricesExport,
  type AllPricesPaintView,
  type AllPricesStatus,
} from './all-prices-painter'

// 所有价格主体（主线程这一半）：时段与档数一行、可点的列头是 DOM；行交给画图 Worker 画，汇总与实时成交也在 Worker 里收
// （all-prices-painter.ts）。这里把设置解析成画法参数、显示 Worker 回报的状态，右键菜单照 ATAS，导出的 CSV 在这里下载。

/**
 * 列头的提示。列名用方向词（主动卖、主动买），ATAS 的叫法 Bid、Ask 写在提示里：Bid 是打在买价上的成交量（主动卖），
 * Ask 是打在卖价上的成交量（主动买），不是盘口的挂单量（#1673）。量都按币写，单位同成交量列。
 */
const hint = (key: SortKey, symbols: UnitSymbols): string => {
  const unit = sameUnitHint('base', symbols)
  const volumeUnit = unitName('base', symbols)
  switch (key) {
    case 'price':
      return t`价格：档位的下沿`
    case 'volume':
      return t`成交量：这段时间在这一档成交的量，单位 ${volumeUnit}`
    case 'trades':
      return t`笔数：这段时间在这一档成交了几笔`
    case 'bid':
      return t`主动卖：这段时间在这一档打在买价上的成交量，不是买一的挂单量${unit}`
    case 'ask':
      return t`主动买：这段时间在这一档打在卖价上的成交量，不是卖一的挂单量${unit}`
    case 'delta':
      return t`Delta = 主动买 − 主动卖，正数带 +。${unit}`
  }
}

export function AllPricesBody({ ctx }: { ctx: PanelContext }) {
  // 行高、列宽跟全局文字大小走：改了要重渲染。
  useThemeRevision()
  useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它各价位的成交`}
        offline={t`All Prices 不显示任何成交`}
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.getVolumeAtPrice) {
    const why = missingReason(source, 'volumeAtPrice')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供按价位汇总的成交`}>
        <p>{t`All Prices 要数据源算好一段时间里每个价位的成交，不拿 K 线去凑`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <AllPricesTable
      key={JSON.stringify([source.id, symbol])}
      ctx={ctx}
      source={source.id}
      symbol={symbol}
      precision={pricePrecision(instrument)}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
      symbols={{ base: instrument.base, quote: instrument.quote }}
    />
  )
}

function statusText(label: string, status: AllPricesStatus, zone: DisplayZone): string {
  if (status.state === 'invalid') return t`${label} · 起止写错了`
  if (status.start === null || status.end === null) return label
  const end = status.live ? t({ message: '现在', context: '句中' }) : formatMonthDayMinute(status.end + 1, zone)
  const start = formatMonthDayMinute(status.start, zone)
  const short = zoneShort(zone)
  const span = t`${start} – ${end}（${short}）`
  const rows = status.rows
  const tail = {
    loading: t`汇总中…`,
    ready: t`${plural(rows, { other: '# 档' })}`,
    empty: t({ message: '没有成交', context: '句中' }),
    error: t`没取到`,
    stale: t`上次结果`,
  }[status.state]
  // 存着的逐笔盖不满这一段时写出来：数是从哪一刻起的、还在不在补、中间缺没缺。
  const missing: string[] = []
  if (status.since !== null) {
    const since = formatMonthDayMinute(status.since, zone)
    missing.push(status.filling ? t`只有 ${since} 起的，还在往回补` : t`只有 ${since} 起的，再早的没有存`)
  }
  if (status.gaps > 0)
    missing.push(
      status.filling && status.since === null
        ? t`${plural(status.gaps, { other: '中间缺 # 段，正在补' })}`
        : t`${plural(status.gaps, { other: '中间缺 # 段' })}`,
    )
  return [...(status.state === 'stale' ? [] : [label]), span, tail, ...missing].join(' · ')
}

function AllPricesTable({
  ctx,
  source,
  symbol,
  precision,
  tick,
  price,
  symbols,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  tick: number
  price: number | null
  /** 量的单位用的基础币（列名里写）。 */
  symbols: UnitSymbols
}) {
  useLingui()
  const { settings, instance } = ctx
  const zone = useDisplayZone()
  const [status, setStatus] = useState<AllPricesStatus>({
    type: 'status',
    state: 'loading',
    start: null,
    end: null,
    live: false,
    rows: 0,
    since: null,
    filling: false,
    gaps: 0,
  })
  const handle = useRef<PaintHandle | null>(null)
  const appearance = tableAppearance(settings)
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  const period = (PERIODS.some(([id]) => id === settings.period) ? settings.period : 'today') as PricePeriod
  const periodLabel = textOf(PERIODS.find(([id]) => id === period)![1])
  const sort: SortOrder = {
    key: SORT_KEYS.includes(settings.sort as SortKey) ? (settings.sort as SortKey) : 'price',
    descending: settings.sortDescending !== false,
  }
  // 成交量那一列的名字带单位（All Prices 的量只按币写：成交量 (SIM1)）。
  const label = (id: string) => {
    if (id === 'volume') return volumeHeader('base', symbols)
    const spec = ctx.spec.columns?.find((column) => column.id === id)
    return spec ? textOf(spec.label) : id
  }
  const layout = layoutPriceColumns(columns, 100)
  const zoneName = zoneLabel(zone)
  const view = (element: HTMLElement): AllPricesPaintView => ({
    period,
    custom: { start: String(settings.customStart ?? ''), end: String(settings.customEnd ?? '') },
    tick: grouping.tick,
    step: grouping.step,
    decimals: appearance.priceDigits ?? priceDecimals(tick, precision, grouping.step),
    sort,
    columns,
    csvColumns: layout.map((column) => [column.id, label(column.id)] as const),
    palette: readAllPricesPalette(element, appearance.altRow),
    font: canvasFont(element, appearance.fontSize, 'sans'),
    rowHeight: appearance.rowHeight,
    size: appearance.size,
  })
  const onReport = (report: unknown) => {
    const message = report as AllPricesStatus | AllPricesExport
    if (message.type === 'status') return setStatus(message)
    const from = status.start === null ? '' : `-${formatFileStamp(status.start, zone)}`
    downloadText(message.text, `${symbol.replace(/[@/]/g, '_')}-all-prices-${period}${from}.csv`)
  }
  const retry = () => handle.current?.input({ type: 'command', name: ALL_PRICES_RETRY })
  const sortBy = (key: SortKey) => {
    const next = nextSort(sort, key)
    ctx.dispatch({ type: 'set', key: 'sort', value: next.key })
    ctx.dispatch({ type: 'set', key: 'sortDescending', value: next.descending })
  }
  // 键盘也能翻：方向键一行、翻页键一页、Home / End 到头到尾，跟滚轮走同一条路交给 Worker。
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const height = event.currentTarget.querySelector('.kc-canvas-table-rows')?.clientHeight ?? 0
    const row = appearance.rowHeight
    const page = Math.max(1, Math.floor(height / row) - 1) * row
    const deltaY = (
      { ArrowDown: row, ArrowUp: -row, PageDown: page, PageUp: -page, End: 1e9, Home: -1e9 } as Record<string, number>
    )[event.key]
    if (deltaY === undefined || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    handle.current?.input({ type: 'wheel', deltaY })
  }
  // 右键菜单照 ATAS 的 All Prices 的 Save to File 与 Settings；Reset、Clone Window、Change Instrument 是面板级的，在 ⋮ 的模板 › 恢复出厂设置、克隆面板与工具条的品种块（#1839）。
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: t`导出 CSV…`,
      disabled: status.state !== 'ready',
      onSelect: () => handle.current?.input({ type: 'command', name: ALL_PRICES_EXPORT }),
    },
    { type: 'separator' },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          tabIndex={0}
          role="group"
          aria-label={t`${symbol} All Prices：方向键、翻页键上下翻，右键打开菜单`}
          className="kc-canvas-table"
          style={tableStyle(appearance)}
          onKeyDown={onKeyDown}
        >
          <div className={`kc-canvas-table-status${status.state === 'stale' ? ' is-stale' : ''}`} role="status">
            {status.state === 'stale' ? (
              <>
                <span>
                  {status.retrying ? t`正在重新汇总` : t`汇总失败`} · {statusText(periodLabel, status, zone)}
                </span>
                <Button size="sm" onClick={retry} disabled={status.retrying}>{t`重试`}</Button>
              </>
            ) : (
              statusText(periodLabel, status, zone)
            )}
          </div>
          <div className="kc-canvas-table-head">
            {layout.map((column) => {
              const sorted = sort.key === column.id
              const sortHint = sorted
                ? sort.descending
                  ? t`从大到小，点一下反过来`
                  : t`从小到大，点一下反过来`
                : t`点一下按这一列排序`
              return (
                <button
                  key={column.id}
                  type="button"
                  title={t({
                    message: `${hint(column.id, symbols)}。点一下按这一列排序，再点一下反过来`,
                    context: 'tooltip',
                  })}
                  className={`kc-canvas-table-col is-sortable${column.id === 'price' ? '' : ' is-end'}${sorted ? ' is-sorted' : ''}`}
                  style={{ width: `${column.width}%` }}
                  onClick={() => sortBy(column.id)}
                  aria-label={t`${label(column.id)}：${sortHint}`}
                >
                  {label(column.id)}
                  {sorted && (
                    <span className="kc-sort-mark" aria-hidden="true">
                      {sort.descending ? '▼' : '▲'}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <PaintSurface
            kind={ALL_PRICES_PAINTER}
            source={source}
            symbol={symbol}
            view={view}
            wheel
            onStatus={onReport}
            onHandle={(next) => {
              handle.current = next
            }}
            className="kc-canvas-table-rows"
            canvasClassName="kc-canvas-table-canvas"
            label={t`${symbol} All Prices：滚轮上下翻`}
          >
            {status.state === 'loading' && <PanelState tag={t`加载中`} title={t`正在汇总这段时间的成交`} />}
            {status.state === 'empty' && (
              <PanelState title={t`这段时间没有成交`}>
                <p>{t`换个时段试试。`}</p>
              </PanelState>
            )}
            {status.state === 'invalid' && (
              <PanelState
                tag={t`待改`}
                title={String(settings.customStart ?? '').trim() ? t`自定义时段写错了` : t`还没填自定义时段`}
                actions={<Button onClick={() => ctx.openSettings('data')}>{t`填写起止…`}</Button>}
              >
                <p>{t`按时区 ${zoneName} 写 2026-10-08/2026-10-08 13:05，起<止，止空为现在`}</p>
              </PanelState>
            )}
            {status.state === 'error' && (
              <PanelErrorState
                tag={t`出错`}
                title={t`没取到汇总`}
                detail={status.message}
                retryLabel={t`重试`}
                onRetry={retry}
              />
            )}
          </PaintSurface>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={t`All Prices 菜单`}>
        <MenuEntries entries={entries} />
      </ContextMenuContent>
    </ContextMenu>
  )
}
