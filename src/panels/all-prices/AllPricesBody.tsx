import { ContextMenu } from '@base-ui/react/context-menu'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState, type KeyboardEvent } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import type { PaintHandle } from '../kit/paint-client'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { tableAppearance, tableStyle } from '../kit/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutPriceColumns, readAllPricesPalette } from './all-prices-draw'
import { PERIODS, SORT_KEYS, nextSort, type PricePeriod, type SortKey, type SortOrder } from './all-prices-model'
import { ALL_PRICES_EXPORT, ALL_PRICES_PAINTER, type AllPricesExport, type AllPricesPaintView, type AllPricesStatus } from './all-prices-painter'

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
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  const feed = source?.feed() ?? null
  const directory = useDirectory(feed ? connections : [])
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它各价位的成交" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (feed === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，所有价格不显示任何成交。</p>
    </PanelState>
  }
  if (!feed.getVolumeAtPrice) {
    return <PanelState tag="不支持" title="这个数据源不提供按价位汇总的成交"><p>所有价格要数据源算好一段时间里每个价位的成交，不拿 K 线去凑。</p></PanelState>
  }
  const instrument = directory?.byRef.get(symbol)
  if (!instrument) return <PanelState tag="加载中" title="正在取品种信息" />
  return <AllPricesTable key={symbol} ctx={ctx} source={source!.id} symbol={symbol} precision={instrument.precision} price={directory?.quotes.get(symbol)?.last ?? null} />
}

/** UTC 的「10-08 00:00」。 */
const minute = (time: number) => new Date(time).toISOString().slice(5, 16).replace('T', ' ')

function statusText(label: string, status: AllPricesStatus): string {
  if (status.state === 'invalid') return `${label} · 起止写错了`
  if (status.start === null || status.end === null) return label
  const span = `${minute(status.start)} – ${status.live ? '现在' : minute(status.end + 1)}（UTC）`
  const tail = { loading: '汇总中…', ready: `${status.rows} 档`, empty: '没有成交', error: '没取到' }[status.state]
  return `${label} · ${span} · ${tail}`
}

/** 浏览器下载：前面加 BOM，Excel 打开时中文表头不乱码。 */
function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function AllPricesTable({ ctx, source, symbol, precision, price }: { ctx: PanelContext; source: string; symbol: string; precision: number; price: number | null }) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<AllPricesStatus>({ type: 'status', state: 'loading', start: null, end: null, live: false, rows: 0 })
  const [attempt, setAttempt] = useState(0)
  const handle = useRef<PaintHandle | null>(null)
  const appearance = tableAppearance(settings)
  const grouping = resolveGrouping(precision, price, Number(settings.grouping))
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  const period = (PERIODS.some(([id]) => id === settings.period) ? settings.period : 'today') as PricePeriod
  const periodLabel = PERIODS.find(([id]) => id === period)![1]
  const sort: SortOrder = { key: SORT_KEYS.includes(settings.sort as SortKey) ? settings.sort as SortKey : 'price', descending: settings.sortDescending !== false }
  const label = (id: string) => ctx.spec.columns?.find((spec) => spec.id === id)?.label ?? id
  const layout = layoutPriceColumns(columns, 100)
  const view = (element: HTMLElement): AllPricesPaintView => ({
    period,
    custom: { start: String(settings.customStart ?? ''), end: String(settings.customEnd ?? '') },
    tick: grouping.tick,
    step: grouping.step,
    decimals: appearance.priceDigits ?? priceDecimals(precision, grouping.step),
    sort,
    columns,
    csvColumns: layout.map((column) => [column.id, label(column.id)] as const),
    palette: readAllPricesPalette(element, appearance.altRow),
    font: `${appearance.fontSize}px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
    rowHeight: appearance.rowHeight,
    size: appearance.size,
  })
  const onReport = (report: unknown) => {
    const message = report as AllPricesStatus | AllPricesExport
    if (message.type === 'status') return setStatus(message)
    const from = status.start === null ? '' : `-${new Date(status.start).toISOString().slice(0, 16).replace(/[-:T]/g, '')}`
    download(message.text, `${symbol.replace(/[@/]/g, '_')}-all-prices-${period}${from}.csv`)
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
    const deltaY = ({ ArrowDown: row, ArrowUp: -row, PageDown: page, PageUp: -page, End: 1e9, Home: -1e9 } as Record<string, number>)[event.key]
    if (deltaY === undefined || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    handle.current?.input({ type: 'wheel', deltaY })
  }
  // 右键菜单照 ATAS 的 All Prices：Save to File、Reset、Clone Window、Change Instrument、Settings。
  const entries: MenuEntry[] = [
    { type: 'item', label: '导出 CSV', disabled: status.state !== 'ready', onSelect: () => handle.current?.input({ type: 'command', name: ALL_PRICES_EXPORT }) },
    { type: 'item', label: '重置', onSelect: () => ctx.dispatch({ type: 'template', op: 'reset' }) },
    { type: 'item', label: '复制面板', disabled: ctx.clone === null, onSelect: () => ctx.clone?.() },
    { type: 'separator' },
    { type: 'item', label: '换品种…', onSelect: () => ctx.openDialog({ type: 'instruments' }) },
    { type: 'item', label: '设置…', onSelect: () => ctx.openSettings() },
  ]

  return <ContextMenu.Root>
    <ContextMenu.Trigger render={<div tabIndex={0} role="group" aria-label={`${symbol} 所有价格：方向键、翻页键上下翻，右键打开菜单`} />}
      className="kc-canvas-table" style={tableStyle(appearance)} onKeyDown={onKeyDown}>
      <div className="kc-canvas-table-status" role="status">{statusText(periodLabel, status)}</div>
      <div className="kc-canvas-table-head">
        {layout.map((column) => {
          const sorted = sort.key === column.id
          return <button key={column.id} type="button" title={`${HINTS[column.id]}。点一下按这一列排序，再点一下反过来`}
            className={`kc-canvas-table-col is-sortable${column.id === 'price' ? '' : ' is-end'}${sorted ? ' is-sorted' : ''}`}
            style={{ width: `${column.width}%` }} onClick={() => sortBy(column.id)}
            aria-label={`${label(column.id)}：${sorted ? (sort.descending ? '从大到小，点一下反过来' : '从小到大，点一下反过来') : '点一下按这一列排序'}`}>
            {label(column.id)}{sorted && <span className="kc-sort-mark" aria-hidden="true">{sort.descending ? '▼' : '▲'}</span>}
          </button>
        })}
      </div>
      <PaintSurface
        key={attempt} kind={ALL_PRICES_PAINTER} source={source} symbol={symbol} view={view} wheel
        onStatus={onReport} onHandle={(next) => { handle.current = next }}
        className="kc-canvas-table-rows" canvasClassName="kc-canvas-table-canvas" label={`${symbol} 所有价格：滚轮上下翻`}
      >
        {status.state === 'loading' && <PanelState tag="加载中" title="正在汇总这段时间的成交" />}
        {status.state === 'empty' && <PanelState tag="空" title="这段时间没有成交"><p>换个时段试试。</p></PanelState>}
        {status.state === 'invalid' && <PanelState tag="待改" title={String(settings.customStart ?? '').trim() ? '自定义时段写错了' : '还没填自定义时段'}
          actions={<Button onClick={() => ctx.openSettings('data')}>填写起止…</Button>}>
          <p>起止按 UTC 写成 2026-10-08 或 2026-10-08 13:05，起要早于止；止留空是到现在。</p>
        </PanelState>}
        {status.state === 'error' && <PanelState tag="出错" title="没取到汇总" actions={<Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>}><p>{status.message}</p></PanelState>}
      </PaintSurface>
    </ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner"><ContextMenu.Popup className="k-pop" aria-label="所有价格菜单">
      <MenuEntries entries={entries} />
    </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>
}
