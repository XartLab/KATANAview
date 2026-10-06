import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Datafeed, Trade } from '@katanaview/chart'
import { feedFor, useDirectory } from '../../connections/data-sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { drawTape, layoutTapeColumns, readTapePalette } from './tape-draw'
import { RECENT, filterTrades, mergeTrades, recentStats, tradeRate } from './tape-model'
import { tapeView } from './tape-settings'

// 逐笔成交带主体：先订实时成交、同时拉最近 RECENT 笔历史，按 id 去重合并（跟图表接数据源的做法一样，先订再拉，不漏）。
// 有新成交或设置变了才重画；列头是 DOM，行画在 Canvas2D 上。速率每半秒更新一次。

export function TapeBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const feed = symbol ? feedFor(symbol, connections) : null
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
  return <TapeList key={symbol} ctx={ctx} feed={feed} symbol={symbol} precision={instrument.precision} />
}

function TapeList({ ctx, feed, symbol, precision }: { ctx: PanelContext; feed: Datafeed; symbol: string; precision: number }) {
  const { settings, instance } = ctx
  const holder = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [rate, setRate] = useState<number | null>(null)
  const [ready, setReady] = useState(false)
  const [filteredOut, setFilteredOut] = useState(false)
  const view = tapeView(settings, resolveColumns(ctx.spec.columns, instance.config.columns))
  const [state] = useState(() => ({ current: { trades: [] as Trade[], dirty: true, filteredOut: false, view } }))
  state.current.view = view
  state.current.dirty = true

  useEffect(() => {
    const current = state.current
    const abort = new AbortController()
    let pending: Trade[] | null = []
    const take = (trades: readonly Trade[]) => {
      current.trades = mergeTrades(current.trades, trades)
      current.dirty = true
      if (current.trades.length > 0) setReady(true)
    }
    const stop = feed.subscribeTrades!({ symbol }, (trades) => { if (pending) pending.push(...trades); else take(trades) })
    const history = feed.getTrades ? feed.getTrades({ symbol, limit: RECENT, signal: abort.signal }) : Promise.resolve([])
    history.then((trades) => { const queued = pending ?? []; pending = null; take([...trades, ...queued]) })
      .catch(() => { const queued = pending ?? []; pending = null; take(queued) })
    const timer = setInterval(() => setRate(current.trades.length ? tradeRate(current.trades, Date.now()) : null), 500)
    return () => { abort.abort(); stop(); clearInterval(timer) }
  }, [feed, symbol, state])

  useEffect(() => {
    const element = canvas.current!
    const box = holder.current!
    const current = state.current
    let frame = 0
    let size = { width: 0, height: 0, ratio: 1 }
    const resize = () => {
      const ratio = window.devicePixelRatio || 1
      size = { width: box.clientWidth, height: box.clientHeight, ratio }
      element.width = Math.round(size.width * ratio)
      element.height = Math.round(size.height * ratio)
      current.dirty = true
    }
    const draw = () => {
      frame = requestAnimationFrame(draw)
      if (!current.dirty || size.width === 0) return
      current.dirty = false
      const { view, trades } = current
      const { average, max } = recentStats(trades)
      const g = element.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const visible = filterTrades(trades, view)
      // 有成交但全被筛掉时，提示一句（只在状态变化时更新 React，不每帧重渲染）。
      const hidden = trades.length > 0 && visible.length === 0
      if (hidden !== current.filteredOut) { current.filteredOut = hidden; setFilteredOut(hidden) }
      drawTape(g, visible, layoutTapeColumns(view.columns, size.width), {
        width: size.width, height: size.height, rowHeight: view.rowHeight, palette: readTapePalette(element, view.colors),
        units: view.units, size: view.size, decimals: view.priceDigits ?? precision, milliseconds: view.milliseconds, average, max,
        font: `${view.fontSize}px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
      })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(box)
    resize()
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [state, precision])

  const layout = layoutTapeColumns(view.columns, 100)
  // 设置里改的面板底色、表头颜色走 CSS 变量，样式表里没设时回到主题色。
  const colors = { '--tape-bg': view.background || undefined, '--tape-head-bg': view.headerBackground || undefined, '--tape-head-fg': view.headerText || undefined } as CSSProperties
  return <div className="kc-tape" style={colors}>
    <div className="kc-tape-status" role="status">{rate === null ? '等成交…' : `${rate.toFixed(1)} 笔/秒`}</div>
    <div className="kc-tape-head">
      {layout.map((column) => <span key={column.id} className={`kc-tape-col is-${column.id}`} style={{ width: `${column.width}%` }}>
        {column.id === 'bar' ? null : ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
      </span>)}
    </div>
    <div ref={holder} className="kc-tape-rows">
      <canvas ref={canvas} className="kc-tape-canvas" role="img" aria-label={`${symbol} 逐笔成交：最新的在最上面`} />
      {!ready && <PanelState tag="等待" title="等成交…" />}
      {ready && filteredOut && <PanelState tag="空" title="最近的成交都被筛掉了"><p>放宽方向或最小金额。</p></PanelState>}
    </div>
  </div>
}
