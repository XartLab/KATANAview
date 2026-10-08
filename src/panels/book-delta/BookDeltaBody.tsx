import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { usePanelHost } from '../kit/host'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { PRICE_WIDTH, readBookDeltaPalette } from './book-delta-draw'
import { historyDepth, PERIODS, type DeltaPeriod } from './book-delta-model'
import { BOOK_DELTA_CENTER, BOOK_DELTA_PAINTER, type BookDeltaStatus, type BookDeltaView } from './book-delta-painter'

// 订单簿 Delta 主体（主线程这一半）：列头是 DOM；行与直方图交给画图 Worker 画，盘口与历史也在 Worker 里收（book-delta-painter.ts）。
// 这里算画法参数（时段、单位、档位、颜色、字体）、显示状态，把滚轮、指针与「回到中间」转过去。

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟市场深度一样）。 */
export const bookDeltaViews = new Map<string, { center(): void }>()

const period = (value: unknown): DeltaPeriod => PERIODS.find(([id]) => id === value)?.[0] ?? '1h'

export function BookDeltaBody({ ctx }: { ctx: PanelContext }) {
  const { instance } = ctx
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  const feed = source?.feed() ?? null
  const directory = useDirectory(feed ? connections : [])
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它的挂单增减" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (feed === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，订单簿 Delta 不显示任何变化。</p>
    </PanelState>
  }
  if (!feed.subscribeDepth || !feed.getDepthHistory) {
    return <PanelState tag="不支持" title="这个数据源不提供盘口历史"><p>订单簿 Delta 要实时盘口，加上时段起点那一刻的盘口。</p></PanelState>
  }
  const instrument = directory?.byRef.get(symbol)
  if (!instrument) return <PanelState tag="加载中" title="正在取品种信息" />
  return <DeltaLadder key={symbol} ctx={ctx} source={source!.id} symbol={symbol} precision={instrument.precision} price={directory?.quotes.get(symbol)?.last ?? null} />
}

function DeltaLadder({ ctx, source, symbol, precision, price }: { ctx: PanelContext; source: string; symbol: string; precision: number; price: number | null }) {
  const { settings, instance } = ctx
  const [status, setStatus] = useState<BookDeltaStatus>({ type: 'status', ready: false, live: false, history: 'loading', covered: true })
  const grouping = resolveGrouping(precision, price, Number(settings.grouping))
  const view = (element: HTMLElement): BookDeltaView => ({
    period: period(settings.period),
    units: settings.units === 'usd' ? 'usd' : 'base',
    tick: grouping.tick,
    step: grouping.step,
    depth: historyDepth(price, grouping.tick * grouping.step),
    decimals: priceDecimals(precision, grouping.step),
    lastDecimals: precision,
    palette: readBookDeltaPalette(element),
    font: `12px ${getComputedStyle(element).getPropertyValue('--font-sans').trim() || 'sans-serif'}`,
  })

  let overlay = null
  if (!status.ready) overlay = <PanelState tag="加载中" title="正在等盘口" />
  else if (status.history === 'error') overlay = <PanelState tag="出错" title="没要到盘口历史，过一会儿再要"><p>{status.message}</p></PanelState>
  else if (status.history === 'missing') overlay = <PanelState tag="没有记录" title="时段起点没有盘口记录"><p>{status.message}</p></PanelState>
  else if (status.history === 'loading') overlay = <PanelState tag="加载中" title="正在取时段起点的盘口" />

  return <div className="kc-book-delta">
    <div className="kc-book-delta-head">
      <span className="kc-book-delta-col is-price" style={{ width: PRICE_WIDTH }}>价格</span>
      <span className="kc-book-delta-col" title="挂单比时段起点多了">增加</span>
      <span className="kc-book-delta-col" title="挂单比时段起点少了：撤单、被成交吃掉的都算在里面">减少</span>
    </div>
    {status.history === 'ready' && !status.covered && <div className="kc-canvas-table-status" role="status">
      时段起点的盘口没铺到现价附近，淡色的价位变没变不知道；选短一点的时段看看。
    </div>}
    <PaintSurface
      kind={BOOK_DELTA_PAINTER} source={source} symbol={symbol} view={view} wheel pointer
      onStatus={(next) => { if ((next as BookDeltaStatus).type === 'status') setStatus(next as BookDeltaStatus) }}
      onHandle={(handle) => {
        if (handle) bookDeltaViews.set(instance.id, { center: () => handle.input({ type: 'command', name: BOOK_DELTA_CENTER }) })
        else bookDeltaViews.delete(instance.id)
      }}
      className="kc-book-delta-rows" canvasClassName="kc-book-delta-canvas"
      label={`${symbol} 订单簿 Delta：每个价位的挂单比时段起点多了还是少了；点一行看它逐段的变化，滚轮看远处的价位`}
      title={status.live ? undefined : '实时盘口未连上'}
    >
      {overlay}
    </PaintSurface>
  </div>
}
