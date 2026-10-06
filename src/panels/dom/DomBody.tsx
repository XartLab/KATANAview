import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState } from 'react'
import { OrderBook, type Datafeed } from '@katanaview/chart'
import { feedFor, useDirectory } from '../../connections/data-sources'
import { Button } from '../../ui/Button'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { drawDom, layoutDomColumns, readPalette, type DomTheme } from './dom-draw'
import { TradeTally, bestBidIndex, domRows, groupSide, priceDecimals, resolveGrouping, topForCenter, type Units } from './dom-model'

// 市场深度主体：订阅盘口与逐笔，按帧合并重画（有新数据才画）。列头是 DOM，行画在一块 Canvas2D 上。
// 照 OpenMarket：上下滚动看远处的档位，「回到中间」让买一回到中间那一行。没滚过时一直跟着买一走。

/** 行高（CSS 像素）。 */
export const ROW_HEIGHT = 20

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟图表的 liveCharts 一样）。 */
export const domViews = new Map<string, { center(): void }>()

export function DomBody({ ctx }: { ctx: PanelContext }) {
  const { instance } = ctx
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = instance.symbol
  const feed = symbol ? feedFor(symbol, connections) : null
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
  return <DomLadder key={symbol} ctx={ctx} feed={feed} symbol={symbol} precision={instrument.precision} price={directory?.quotes.get(symbol)?.last ?? null} />
}

function DomLadder({ ctx, feed, symbol, precision, price }: { ctx: PanelContext; feed: Datafeed; symbol: string; precision: number; price: number | null }) {
  const { settings, instance } = ctx
  const holder = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [live, setLive] = useState(false)
  const [ready, setReady] = useState(false)
  const grouping = resolveGrouping(precision, price, Number(settings.grouping))
  const columns = resolveColumns(ctx.spec.columns, instance.config.columns)
  // 画图要的东西放在一处：订阅回调与帧循环都读它，设置一变就标脏。
  const [state] = useState(() => ({
    current: {
      book: new OrderBook(),
      tally: new TradeTally(grouping.tick),
      dirty: true,
      /** 用户滚过之后最上面一行的档位；null 表示跟着买一。 */
      anchor: null as number | null,
      wheel: 0,
      top: 0,
      view: { units: 'base' as Units, sensitivity: 50, theme: 'ocean' as DomTheme, step: 1, tick: grouping.tick, decimals: 0, columns },
    },
  }))
  state.current.view = {
    units: settings.units === 'usd' ? 'usd' : 'base',
    sensitivity: Number(settings.sensitivity),
    theme: settings.theme === 'katana' ? 'katana' : 'ocean',
    step: grouping.step,
    tick: grouping.tick,
    decimals: priceDecimals(precision, grouping.step),
    columns,
  }
  state.current.dirty = true

  useEffect(() => {
    const current = state.current
    const stopDepth = feed.subscribeDepth!({ symbol }, (update) => {
      current.book.apply(update)
      current.dirty = true
      if (current.book.time !== null) setReady(true)
    }, (connected) => setLive(connected))
    const stopTrades = feed.subscribeTrades!({ symbol }, (trades) => { current.tally.add(trades); current.dirty = true })
    domViews.set(instance.id, { center: () => { current.anchor = null; current.wheel = 0; current.dirty = true } })
    return () => { stopDepth(); stopTrades(); domViews.delete(instance.id) }
  }, [feed, symbol, instance.id, state])

  // 帧循环：有新数据或尺寸变了才画。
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
      const { view, book } = current
      const count = Math.ceil(size.height / ROW_HEIGHT)
      const best = bestBidIndex(groupSide(book.bids, view.tick, view.step, 'bid'))
      if (current.anchor === null && best !== null) current.top = topForCenter(best, Math.floor(count / 2))
      else if (current.anchor !== null) current.top = current.anchor
      const rows = domRows({ bids: book.bids, asks: book.asks, tally: current.tally, tick: view.tick, step: view.step, units: view.units, top: current.top, count })
      const g = element.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const style = getComputedStyle(element)
      drawDom(g, best === null ? [] : rows, layoutDomColumns(view.columns, size.width), {
        width: size.width, height: size.height, rowHeight: ROW_HEIGHT, palette: readPalette(element, view.theme),
        sensitivity: view.sensitivity, decimals: view.decimals, font: `12px ${style.getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
      })
    }
    // 滚轮：按像素累计，满一行挪一行；往下滚看更低的价。第一次滚就从「跟着买一」切到「停在这里」。
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      current.wheel += event.deltaY
      const rows = Math.trunc(current.wheel / ROW_HEIGHT)
      if (rows === 0) return
      current.wheel -= rows * ROW_HEIGHT
      current.anchor = (current.anchor ?? current.top) - rows
      current.dirty = true
    }
    const observer = new ResizeObserver(resize)
    observer.observe(box)
    resize()
    box.addEventListener('wheel', onWheel, { passive: false })
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); observer.disconnect(); box.removeEventListener('wheel', onWheel) }
  }, [state])

  const layout = layoutDomColumns(columns, 100)
  return <div className="kc-dom" data-dom-theme={state.current.view.theme}>
    <div className="kc-dom-head">
      {layout.map((column) => <span key={column.id} className={`kc-dom-col is-${column.id}`} style={{ width: `${column.width}%` }}>
        {ctx.spec.columns?.find((spec) => spec.id === column.id)?.label}
      </span>)}
    </div>
    <div ref={holder} className="kc-dom-rows" title={live ? undefined : '实时盘口未连上'}>
      <canvas ref={canvas} className="kc-dom-canvas" role="img" aria-label={`${symbol} 市场深度：滚轮看远处的档位`} />
      {!ready && <PanelState tag="加载中" title="正在等盘口" />}
    </div>
  </div>
}

