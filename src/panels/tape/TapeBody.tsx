import { useSelector } from '@tanstack/react-store'
import { useState, type CSSProperties } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { layoutTapeColumns, readTapePalette } from './tape-draw'
import { TAPE_PAINTER, type TapePaintView, type TapeStatus } from './tape-painter'
import { tapeView } from './tape-settings'

// 逐笔成交带主体（主线程这一半）：速率与列头是 DOM；行交给画图 Worker 画，成交也在 Worker 里收（tape-painter.ts）。
// 这里把设置解析成画法参数、读颜色与字体，显示 Worker 回报的状态。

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

function TapeList({ ctx, source, symbol, precision }: { ctx: PanelContext; source: string; symbol: string; precision: number }) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<TapeStatus>({ ready: false, filteredOut: false, rate: null })
  const view = tapeView(settings, resolveColumns(ctx.spec.columns, instance.config.columns))
  const paintView = (element: HTMLElement): TapePaintView => ({
    ...view,
    palette: readTapePalette(element, view.colors),
    font: `${view.fontSize}px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
    decimals: precision,
  })

  const layout = layoutTapeColumns(view.columns, 100)
  // 设置里改的面板底色、表头颜色走 CSS 变量，样式表里没设时回到主题色。
  const colors = { '--tape-bg': view.background || undefined, '--tape-head-bg': view.headerBackground || undefined, '--tape-head-fg': view.headerText || undefined } as CSSProperties
  return <div className="kc-tape" style={colors}>
    <div className="kc-tape-status" role="status">{status.rate === null ? '等成交…' : `${status.rate.toFixed(1)} 笔/秒`}</div>
    <div className="kc-tape-head">
      {layout.map((column) => <span key={column.id} className={`kc-tape-col is-${column.id}`} style={{ width: `${column.width}%` }}>
        {column.id === 'bar' ? null : ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
      </span>)}
    </div>
    <PaintSurface
      kind={TAPE_PAINTER} source={source} symbol={symbol} view={paintView}
      onStatus={(next) => setStatus(next as TapeStatus)}
      className="kc-tape-rows" canvasClassName="kc-tape-canvas" label={`${symbol} 逐笔成交：最新的在最上面`}
    >
      {!status.ready && <PanelState tag="等待" title="等成交…" />}
      {status.ready && status.filteredOut && <PanelState tag="空" title="最近的成交都被筛掉了"><p>放宽方向或最小金额。</p></PanelState>}
    </PaintSurface>
  </div>
}
