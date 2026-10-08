import { ContextMenu } from '@base-ui/react/context-menu'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { playTone } from '../kit/alert-sound'
import { freezeClearEntries, useFreezeClear } from '../kit/freeze-clear'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { tableStyle } from '../kit/table-appearance'
import type { MenuEntry, PanelContext } from '../kit/types'
import { layoutTapeColumns, readTapePalette } from './tape-draw'
import { StrengthBar } from './StrengthBar'
import { tapeAlerts } from './tape-alerts'
import { TAPE_PAINTER, type TapeAlertEvent, type TapePaintView, type TapeStatus } from './tape-painter'
import { tapeView } from './tape-settings'

// 逐笔成交带主体（主线程这一半）：速率与列头是 DOM；行交给画图 Worker 画，成交也在 Worker 里收（tape-painter.ts）。
// 这里把设置解析成画法参数、读颜色与字体，显示 Worker 回报的状态；冻结与清空是成交带类面板共用的（kit/freeze-clear.ts）。

export function TapeBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  const feed = source?.feed() ?? null
  const directory = useDirectory(feed ? connections : [])
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它的逐笔成交" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (feed === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，逐笔成交带不显示任何成交。</p>
    </PanelState>
  }
  if (!feed.subscribeTrades) return <PanelState tag="不支持" title="这个数据源不提供逐笔成交" />
  const instrument = directory?.byRef.get(symbol)
  if (!instrument) return <PanelState tag="加载中" title="正在取品种信息" />
  return <TapeList key={symbol} ctx={ctx} source={source!.id} symbol={symbol} precision={instrument.precision} />
}

/** 同一种提示音最快隔多久响一次（毫秒）。 */
const TONE_GAP_MS = 400

/** 列头靠左的列（其余靠右）。 */
const START = new Set(['bar', 'price'])

function TapeList({ ctx, source, symbol, precision }: { ctx: PanelContext; source: string; symbol: string; precision: number }) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<TapeStatus>({ type: 'status', ready: false, filteredOut: false, rate: null, strength: null })
  /** 同一种提示音最快隔多久响一次：一阵密集成交别连成一片。 */
  const played = useRef(new Map<string, number>())
  const { frozen, register, onKeyDown } = useFreezeClear(instance.id)
  const view = tapeView(settings, resolveColumns(ctx.spec.columns, instance.config.columns))
  const paintView = (element: HTMLElement): TapePaintView => ({
    ...view,
    palette: readTapePalette(element, view.colors, view.altRow),
    font: `${view.fontSize}px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
    decimals: precision,
    frozen,
    alerts: tapeAlerts(instance.config.layers),
  })
  const onReport = (report: unknown) => {
    const message = report as TapeStatus | TapeAlertEvent
    if (message.type === 'status') return setStatus(message)
    const now = performance.now()
    if (now - (played.current.get(message.tone) ?? -Infinity) < TONE_GAP_MS) return
    played.current.set(message.tone, now)
    playTone(message.tone)
  }
  // 右键菜单照 ATAS Smart Tape 的 Freeze、Reset（我们叫清空）、Clone Window、Settings。
  const entries: MenuEntry[] = [
    ...freezeClearEntries(instance.id, frozen),
    { type: 'item', label: '复制面板', disabled: ctx.clone === null, onSelect: () => ctx.clone?.() },
    { type: 'separator' },
    { type: 'item', label: '设置…', onSelect: () => ctx.openSettings() },
  ]

  const layout = layoutTapeColumns(view.columns, 100)
  return <ContextMenu.Root>
    <ContextMenu.Trigger render={<div tabIndex={0} role="group" aria-label={`${symbol} 逐笔成交：Ctrl+R 清空，右键打开菜单`} />}
      className="kc-canvas-table" style={tableStyle(view)} onKeyDown={onKeyDown}>
      <div className="kc-canvas-table-status kc-tape-status" role="status">
        <span>{status.rate === null ? '等成交…' : `${status.rate.toFixed(1)} 笔/秒`}{frozen ? ' · 已冻结' : ''}</span>
        {status.strength !== null && <StrengthBar buy={status.strength} />}
      </div>
      <div className="kc-canvas-table-head">
        {layout.map((column) => <span key={column.id} className={`kc-canvas-table-col${START.has(column.id) ? '' : ' is-end'}`} style={{ width: `${column.width}%` }}>
          {column.id === 'bar' ? null : ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
        </span>)}
      </div>
      <PaintSurface
        kind={TAPE_PAINTER} source={source} symbol={symbol} view={paintView}
        onStatus={onReport} onHandle={register}
        className="kc-canvas-table-rows" canvasClassName="kc-canvas-table-canvas" label={`${symbol} 逐笔成交：最新的在最上面`}
      >
        {!status.ready && <PanelState tag="等待" title="等成交…" />}
        {status.ready && status.filteredOut && <PanelState tag="空" title="最近的成交都被筛掉了"><p>放宽方向、最小金额或过滤条件。</p></PanelState>}
      </PaintSurface>
    </ContextMenu.Trigger>
    {/* 菜单开着时焦点在菜单里（它挂在面板外面），菜单上写着 Ctrl+R，也在这里拦下。 */}
    <ContextMenu.Portal><ContextMenu.Positioner className="kc-menu-positioner"><ContextMenu.Popup className="k-pop" aria-label="逐笔成交菜单" onKeyDown={onKeyDown}>
      <MenuEntries entries={entries} />
    </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>
}
