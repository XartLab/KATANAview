// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { priceDecimals, resolveGrouping } from '../kit/grouping'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import type { PanelContext } from '../kit/types'
import { PRICE_WIDTH, readBookDeltaPalette } from './book-delta-draw'
import { historyDepth, PERIODS, type DeltaPeriod } from './book-delta-model'
import { BOOK_DELTA_CENTER, BOOK_DELTA_PAINTER, type BookDeltaStatus, type BookDeltaView } from './book-delta-painter'
import { canvasFont } from '../kit/canvas-font'

// 订单簿 Delta 主体（主线程这一半）：列头是 DOM；行与直方图交给画图 Worker 画，盘口与历史也在 Worker 里收（book-delta-painter.ts）。
// 这里算画法参数（时段、单位、档位、颜色、字体）、显示状态，把滚轮、指针与「回到中间」转过去。

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟市场深度一样）。 */
export const bookDeltaViews = new Map<string, { center(): void }>()

const period = (value: unknown): DeltaPeriod => PERIODS.find(([id]) => id === value)?.[0] ?? '1h'

export function BookDeltaBody({ ctx }: { ctx: PanelContext }) {
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle="选择一个品种看它的挂单增减"
        offline="订单簿 Delta 不显示任何变化"
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.subscribeDepth || !feed.getDepthHistory) {
    const why = missingReason(source, 'depth', 'depthHistory')
    return (
      <PanelState tag="不支持" title="这个数据源不提供订单簿历史">
        <p>订单簿 Delta 要实时订单簿，加上时段起点那一刻的订单簿。</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <DeltaLadder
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

function DeltaLadder({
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
  const [status, setStatus] = useState<BookDeltaStatus>({
    type: 'status',
    ready: false,
    live: false,
    history: 'loading',
    covered: true,
  })
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  const view = (element: HTMLElement): BookDeltaView => ({
    period: period(settings.period),
    units: settings.units === 'usd' ? 'usd' : 'base',
    tick: grouping.tick,
    step: grouping.step,
    depth: historyDepth(price, grouping.tick * grouping.step),
    decimals: priceDecimals(tick, precision, grouping.step),
    lastDecimals: precision,
    palette: readBookDeltaPalette(element),
    font: canvasFont(element, 'data', 'sans'),
  })

  let overlay = null
  if (!status.ready) overlay = <PanelState tag="加载中" title="正在等订单簿" />
  else if (status.history === 'error')
    overlay = (
      <PanelState tag="出错" title="没要到订单簿历史，过一会儿再要">
        <p>{status.message}</p>
      </PanelState>
    )
  else if (status.history === 'missing')
    overlay = (
      <PanelState tag="没有记录" title="时段起点没有订单簿记录">
        <p>{status.message}</p>
      </PanelState>
    )
  else if (status.history === 'loading') overlay = <PanelState tag="加载中" title="正在取时段起点的订单簿" />

  return (
    <div className="kc-book-delta">
      <div className="kc-book-delta-head">
        <span className="kc-book-delta-col is-price" style={{ width: PRICE_WIDTH }}>
          价格
        </span>
        <span className="kc-book-delta-col" title="挂单比时段起点多了">
          增加
        </span>
        <span className="kc-book-delta-col" title="挂单比时段起点少了：撤单、被成交吃掉的都算在里面">
          减少
        </span>
      </div>
      {status.history === 'ready' && !status.covered && (
        <div className="kc-canvas-table-status" role="status">
          时段起点的订单簿没铺到现价附近，淡色的价位变没变不知道；选短一点的时段看看。
        </div>
      )}
      <PaintSurface
        kind={BOOK_DELTA_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        wheel
        pointer
        onStatus={(next) => {
          if ((next as BookDeltaStatus).type === 'status') setStatus(next as BookDeltaStatus)
        }}
        onHandle={(handle) => {
          if (handle)
            bookDeltaViews.set(instance.id, {
              center: () => handle.input({ type: 'command', name: BOOK_DELTA_CENTER }),
            })
          else bookDeltaViews.delete(instance.id)
        }}
        className="kc-book-delta-rows"
        canvasClassName="kc-book-delta-canvas"
        label={`${symbol} 订单簿 Delta：每个价位的挂单比时段起点多了还是少了；点一行看它逐段的变化，滚轮看远处的价位`}
        title={status.live ? undefined : '实时订单簿未连上'}
      >
        {overlay}
      </PaintSurface>
    </div>
  )
}
