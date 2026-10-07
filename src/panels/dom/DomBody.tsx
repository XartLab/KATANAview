import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { usePanelHost } from '../kit/host'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { layoutDomColumns, readPalette } from './dom-draw'
import { DOM_CENTER, DOM_PAINTER, type DomStatus, type DomView } from './dom-painter'

// 市场深度主体（主线程这一半）：列头是 DOM；行交给画图 Worker 画，数据也在 Worker 里收（dom-painter.ts）。
// 这里算画法参数（档位、颜色、字体）、显示状态，把滚轮与「回到中间」转过去。

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟图表的 liveCharts 一样）。 */
export const domViews = new Map<string, { center(): void }>()

export function DomBody({ ctx }: { ctx: PanelContext }) {
  const { instance } = ctx
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  const feed = source?.feed() ?? null
  const directory = useDirectory(feed ? connections : [])
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它的盘口" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (feed === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，市场深度不显示任何挂单。</p>
    </PanelState>
  }
  if (!feed.subscribeDepth || !feed.subscribeTrades) {
    return <PanelState tag="不支持" title="这个数据源不提供盘口或逐笔"><p>市场深度要实时盘口与逐笔成交。</p></PanelState>
  }
  const instrument = directory?.byRef.get(symbol)
  if (!instrument) return <PanelState tag="加载中" title="正在取品种信息" />
  return <DomLadder key={symbol} ctx={ctx} source={source!.id} symbol={symbol} precision={instrument.precision} price={directory?.quotes.get(symbol)?.last ?? null} />
}

function DomLadder({ ctx, source, symbol, precision, price }: { ctx: PanelContext; source: string; symbol: string; precision: number; price: number | null }) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<DomStatus>({ ready: false, live: false })
  const grouping = resolveGrouping(precision, price, Number(settings.grouping))
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  const theme = settings.theme === 'katana' ? 'katana' : 'ocean'
  const view = (element: HTMLElement): DomView => ({
    units: settings.units === 'usd' ? 'usd' : 'base',
    sensitivity: Number(settings.sensitivity),
    step: grouping.step,
    tick: grouping.tick,
    decimals: priceDecimals(precision, grouping.step),
    columns,
    palette: readPalette(element, theme),
    font: `12px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
  })

  const layout = layoutDomColumns(columns, 100)
  return <div className="kc-dom" data-dom-theme={theme}>
    <div className="kc-dom-head">
      {layout.map((column) => <span key={column.id} className={`kc-dom-col is-${column.id}`} style={{ width: `${column.width}%` }}>
        {ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
      </span>)}
    </div>
    <PaintSurface
      kind={DOM_PAINTER} source={source} symbol={symbol} view={view} wheel
      onStatus={(next) => setStatus(next as DomStatus)}
      onHandle={(handle) => {
        if (handle) domViews.set(instance.id, { center: () => handle.input({ type: 'command', name: DOM_CENTER }) })
        else domViews.delete(instance.id)
      }}
      className="kc-dom-rows" canvasClassName="kc-dom-canvas" label={`${symbol} 市场深度：滚轮看远处的档位`}
      title={status.live ? undefined : '实时盘口未连上'}
    >
      {!status.ready && <PanelState tag="加载中" title="正在等盘口" />}
    </PaintSurface>
  </div>
}
