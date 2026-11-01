// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useRef, useState, type KeyboardEvent } from 'react'
import { formatFileStamp, formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { zoneLabel, zoneShort, type DisplayZone } from '../../time/zone'
import { Button } from '../../ui/Button'
import { canvasFont } from '../kit/canvas-font'
import { labelText } from '../kit/label-text'
import { resolveColumns } from '../kit/config'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { downloadText } from '../kit/download'
import { MenuEntries } from '../kit/MenuEntries'
import type { PaintHandle } from '../kit/paint-client'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import { tableAppearance, tableStyle } from '../kit/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutPriceColumns, readAllPricesPalette } from './all-prices-draw'
import { PERIODS, SORT_KEYS, nextSort, type PricePeriod, type SortKey, type SortOrder } from './all-prices-model'
import {
  ALL_PRICES_EXPORT,
  ALL_PRICES_PAINTER,
  type AllPricesExport,
  type AllPricesPaintView,
  type AllPricesStatus,
} from './all-prices-painter'

// 所有价格主体（主线程这一半）：时段与档数一行、可点的列头是 DOM；行交给画图 Worker 画，汇总与实时成交也在 Worker 里收
// （all-prices-painter.ts）。这里把设置解析成画法参数、显示 Worker 回报的状态，右键菜单照 ATAS，导出的 CSV 在这里下载。

/** 列头的提示：Bid、Ask 照 ATAS 的说法（Bid 是主动卖、打在买价上；Ask 是主动买、打在卖价上）。 */
const HINTS: Record<SortKey, string> = {
  price: '价格：档位的下沿',
  volume: '成交量：这段时间在这一档成交的量',
  trades: '笔数：这段时间在这一档成交了几笔',
  bid: 'Bid：主动卖的量（打在买价上）',
  ask: 'Ask：主动买的量（打在卖价上）',
  delta: 'Delta = Ask − Bid',
}

export function AllPricesBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle="选择一个品种看它各价位的成交"
        offline="All Prices 不显示任何成交"
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.getVolumeAtPrice) {
    const why = missingReason(source, 'volumeAtPrice')
    return (
      <PanelState tag="不支持" title="这个数据源不提供按价位汇总的成交">
        <p>All Prices 要数据源算好一段时间里每个价位的成交，不拿 K 线去凑。</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <AllPricesTable
      key={symbol}
      ctx={ctx}
      source={source.id}
      symbol={symbol}
      precision={instrument.precision}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
    />
  )
}

function statusText(label: string, status: AllPricesStatus, zone: DisplayZone): string {
  if (status.state === 'invalid') return `${label} · 起止写错了`
  if (status.start === null || status.end === null) return label
  const span = `${formatMonthDayMinute(status.start, zone)} – ${status.live ? '现在' : formatMonthDayMinute(status.end + 1, zone)}（${zoneShort(zone)}）`
  const tail = { loading: '汇总中…', ready: `${status.rows} 档`, empty: '没有成交', error: '没取到' }[status.state]
  return `${label} · ${span} · ${tail}`
}

function AllPricesTable({
  ctx,
  source,
  symbol,
  precision,
  tick,
  price,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  tick: number
  price: number | null
}) {
  const { settings, instance } = ctx
  const zone = useDisplayZone()
  const [status, setStatus] = useState<AllPricesStatus>({
    type: 'status',
    state: 'loading',
    start: null,
    end: null,
    live: false,
    rows: 0,
  })
  const [attempt, setAttempt] = useState(0)
  const handle = useRef<PaintHandle | null>(null)
  const appearance = tableAppearance(settings)
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  const period = (PERIODS.some(([id]) => id === settings.period) ? settings.period : 'today') as PricePeriod
  const periodLabel = PERIODS.find(([id]) => id === period)![1]
  const sort: SortOrder = {
    key: SORT_KEYS.includes(settings.sort as SortKey) ? (settings.sort as SortKey) : 'price',
    descending: settings.sortDescending !== false,
  }
  const label = (id: string) => {
    const spec = ctx.spec.columns?.find((column) => column.id === id)
    return spec ? labelText(spec.label) : id
  }
  const layout = layoutPriceColumns(columns, 100)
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
  // 右键菜单照 ATAS 的 All Prices：Save to File、Reset、Clone Window、Change Instrument、Settings。
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: '导出 CSV',
      disabled: status.state !== 'ready',
      onSelect: () => handle.current?.input({ type: 'command', name: ALL_PRICES_EXPORT }),
    },
    { type: 'item', label: '重置', onSelect: () => ctx.dispatch({ type: 'template', op: 'reset' }) },
    { type: 'item', label: '复制面板', disabled: ctx.clone === null, onSelect: () => ctx.clone?.() },
    { type: 'separator' },
    { type: 'item', label: '换品种…', onSelect: () => ctx.openDialog({ type: 'instruments' }) },
    { type: 'item', label: '设置…', onSelect: () => ctx.toggleSettings() },
  ]

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div tabIndex={0} role="group" aria-label={`${symbol} All Prices：方向键、翻页键上下翻，右键打开菜单`} />
        }
        className="kc-canvas-table"
        style={tableStyle(appearance)}
        onKeyDown={onKeyDown}
      >
        <div className="kc-canvas-table-status" role="status">
          {statusText(periodLabel, status, zone)}
        </div>
        <div className="kc-canvas-table-head">
          {layout.map((column) => {
            const sorted = sort.key === column.id
            return (
              <button
                key={column.id}
                type="button"
                title={`${HINTS[column.id]}。点一下按这一列排序，再点一下反过来`}
                className={`kc-canvas-table-col is-sortable${column.id === 'price' ? '' : ' is-end'}${sorted ? ' is-sorted' : ''}`}
                style={{ width: `${column.width}%` }}
                onClick={() => sortBy(column.id)}
                aria-label={`${label(column.id)}：${sorted ? (sort.descending ? '从大到小，点一下反过来' : '从小到大，点一下反过来') : '点一下按这一列排序'}`}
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
          key={attempt}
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
          label={`${symbol} All Prices：滚轮上下翻`}
        >
          {status.state === 'loading' && <PanelState tag="加载中" title="正在汇总这段时间的成交" />}
          {status.state === 'empty' && (
            <PanelState title="这段时间没有成交">
              <p>换个时段试试。</p>
            </PanelState>
          )}
          {status.state === 'invalid' && (
            <PanelState
              tag="待改"
              title={String(settings.customStart ?? '').trim() ? '自定义时段写错了' : '还没填自定义时段'}
              actions={<Button onClick={() => ctx.openSettings('data')}>填写起止…</Button>}
            >
              <p>
                起止按显示时区（{zoneLabel(zone)}）写成 2026-10-08 或 2026-10-08 13:05，起要早于止；止留空是到现在。
              </p>
            </PanelState>
          )}
          {status.state === 'error' && (
            <PanelState
              tag="出错"
              title="没取到汇总"
              actions={<Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>}
            >
              <p>{status.message}</p>
            </PanelState>
          )}
        </PaintSurface>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup className="k-pop" aria-label="All Prices 菜单">
            <MenuEntries entries={entries} />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
