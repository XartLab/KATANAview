import { ContextMenu } from '@base-ui/react/context-menu'
import { createStore, useSelector } from '@tanstack/react-store'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { downloadText } from '../kit/download'
import { MenuEntries } from '../kit/MenuEntries'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { tableStyle } from '../kit/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutSpreadColumns, readSpreadPalette } from './bid-ask-draw'
import { BID_ASK_EXPORT, BID_ASK_PAINTER, BID_ASK_RESET, type BidAskExport, type BidAskPaintView, type BidAskStatus } from './bid-ask-painter'
import { bidAskView } from './bid-ask-settings'

// Bid/Ask Tape 主体（主线程这一半）：段数一行、列头是 DOM；行交给画图 Worker 画，成交也在 Worker 里收（bid-ask-painter.ts）。
// 冻结是这一刻的界面状态，不存进工作区：工具条与主体经 bidAskFrozen 共用；清空、导出经 bidAskTapes 找到 Worker 里的那一个。

/** 工具条的清空、导出够不着主体，经这张表找到它（跟热力图的「回到实时」一样）。 */
export const bidAskTapes = new Map<string, { reset(): void; exportCsv(): void }>()
/** 每个面板冻没冻结。 */
export const bidAskFrozen = createStore<Record<string, boolean>>({})
/** 冻结只对开着的表有用：没有表（没选品种、没连接、还在加载）时按了也不记。 */
export const toggleFreeze = (id: string) => { if (bidAskTapes.has(id)) bidAskFrozen.setState((state) => ({ ...state, [id]: !state[id] })) }
export const resetTape = (id: string) => bidAskTapes.get(id)?.reset()

/** 列头靠右的列（时间靠左）。 */
const END = new Set(['bid', 'ask', 'delta', 'bidSize', 'between', 'askSize'])

export function BidAskBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  const feed = source?.feed() ?? null
  const directory = useDirectory(feed ? connections : [])
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它每个价差里的成交" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (feed === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，Bid/Ask Tape 不显示任何成交。</p>
    </PanelState>
  }
  if (!feed.subscribeTrades) return <PanelState tag="不支持" title="这个数据源不提供逐笔成交" />
  const instrument = directory?.byRef.get(symbol)
  if (!instrument) return <PanelState tag="加载中" title="正在取品种信息" />
  return <SpreadList key={symbol} ctx={ctx} source={source!.id} symbol={symbol} precision={instrument.precision} />
}

function SpreadList({ ctx, source, symbol, precision }: { ctx: PanelContext; source: string; symbol: string; precision: number }) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<BidAskStatus>({ type: 'status', ready: false, rows: 0, unquoted: false })
  const frozen = useSelector(bidAskFrozen, (state) => state[instance.id] ?? false)
  useEffect(() => () => {
    bidAskTapes.delete(instance.id)
    bidAskFrozen.setState(({ [instance.id]: _gone, ...rest }) => rest)
  }, [instance.id])
  const view = bidAskView(settings, resolveColumns(ctx.spec.columns, instance.config.columns))
  const paintView = (element: HTMLElement): BidAskPaintView => ({
    columns: view.columns,
    palette: readSpreadPalette(element, view.colors, view.altRow),
    font: `${view.fontSize}px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
    rowHeight: view.rowHeight,
    decimals: view.priceDigits ?? precision,
    size: view.size,
    milliseconds: view.milliseconds,
    frozen,
  })
  const onReport = (report: unknown) => {
    const message = report as BidAskStatus | BidAskExport
    if (message.type === 'status') return setStatus(message)
    downloadText(message.text, `${symbol.replace(/[@/]/g, '_')}-bid-ask-tape-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.csv`)
  }
  // ATAS 8.0.15：Ctrl+R 清空（浏览器默认是刷新页面，面板有焦点时拦下）。
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyR') {
      event.preventDefault()
      resetTape(instance.id)
    }
  }
  // 右键菜单照 ATAS 的 Bid/Ask Tape：Freeze、Save to file、Settings、Clone window、Reset。
  const entries: MenuEntry[] = [
    { type: 'item', label: '冻结', checked: frozen, onSelect: () => toggleFreeze(instance.id) },
    { type: 'item', label: '导出 CSV', disabled: status.rows === 0, onSelect: () => bidAskTapes.get(instance.id)?.exportCsv() },
    { type: 'item', label: '清空', keys: 'Ctrl+R', onSelect: () => resetTape(instance.id) },
    { type: 'item', label: '复制面板', disabled: ctx.clone === null, onSelect: () => ctx.clone?.() },
    { type: 'separator' },
    { type: 'item', label: '设置…', onSelect: () => ctx.openSettings() },
  ]

  const layout = layoutSpreadColumns(view.columns, 100)
  return <ContextMenu.Root>
    <ContextMenu.Trigger render={<div tabIndex={0} role="group" aria-label={`${symbol} Bid/Ask Tape：Ctrl+R 清空，右键打开菜单`} />}
      className="kc-canvas-table" style={tableStyle(view)} onKeyDown={onKeyDown}>
      <div className="kc-canvas-table-status" role="status">{status.ready ? `${status.rows} 段` : '等成交…'}{frozen ? ' · 已冻结' : ''}</div>
      <div className="kc-canvas-table-head">
        {layout.map((column) => <span key={column.id} className={`kc-canvas-table-col${END.has(column.id) ? ' is-end' : ''}`} style={{ width: `${column.width}%` }}>
          {ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
        </span>)}
      </div>
      <PaintSurface
        kind={BID_ASK_PAINTER} source={source} symbol={symbol} view={paintView}
        onStatus={onReport}
        onHandle={(handle) => {
          if (handle) bidAskTapes.set(instance.id, { reset: () => handle.input({ type: 'command', name: BID_ASK_RESET }), exportCsv: () => handle.input({ type: 'command', name: BID_ASK_EXPORT }) })
          else bidAskTapes.delete(instance.id)
        }}
        className="kc-canvas-table-rows" canvasClassName="kc-canvas-table-canvas" label={`${symbol} 每个价差里的成交：最新的在最上面`}
      >
        {!status.ready && <PanelState tag="等待" title="等成交…" />}
        {status.ready && status.unquoted && <PanelState tag="不支持" title="这个数据源的成交不带买一卖一"><p>分不出打在买一、价差内还是卖一。</p></PanelState>}
      </PaintSurface>
    </ContextMenu.Trigger>
    {/* 菜单开着时焦点在菜单里（它挂在面板外面），菜单上写着 Ctrl+R，也在这里拦下。 */}
    <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner"><ContextMenu.Popup className="k-pop" aria-label="Bid/Ask Tape 菜单" onKeyDown={onKeyDown}>
      <MenuEntries entries={entries} />
    </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>
}
