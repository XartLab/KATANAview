// SPDX-License-Identifier: AGPL-3.0-only
import { followTheme } from '../kit/market/follow-theme'
import { useLingui } from '@lingui/react/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { useContext, useState } from 'react'
import { formatHourMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { textOf } from '../../i18n/text'
import { priceDecimals, resolveGrouping } from '../kit/toolbar/grouping'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { BookVenues } from '../kit/market/book-venues'
import { PanelErrorState } from '../kit/PanelErrorState'
import { PanelState } from '../kit/PanelState'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { PRICE_WIDTH, readBookDeltaPalette } from './book-delta-draw'
import { historyDepth, PERIODS, type DeltaPeriod } from './book-delta-model'
import { BOOK_DELTA_CENTER, BOOK_DELTA_PAINTER, type BookDeltaStatus, type BookDeltaView } from './book-delta-painter'
import { canvasFont } from '../kit/paint/canvas-font'

// 订单簿 Delta 主体（主线程这一半）：列头是 DOM；行与直方图交给画图 Worker 画，盘口与历史也在 Worker 里收（book-delta-painter.ts）。
// 这里算画法参数（时段、单位、档位、颜色、字体）、显示状态，把滚轮、指针与「回到中间」转过去。

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟市场深度一样）。 */
export const bookDeltaViews = new Map<string, { center(): void }>()

const period = (value: unknown): DeltaPeriod => PERIODS.find(([id]) => id === value)?.[0] ?? '1h'

export function BookDeltaBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const venues = useContext(BookVenues)
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的挂单增减`}
        offline={t`订单簿 Delta 不显示任何变化`}
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.subscribeDepth) {
    const why = missingReason(source, 'depth')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供订单簿`} actions={<ChangeSymbolButton ctx={ctx} />}>
        <p>{t`订单簿 Delta 需要实时深度。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <DeltaLadder
      key={symbol}
      liveOnly={!!venues || !feed.getDepthHistory}
      ctx={ctx}
      source={source.id}
      symbol={symbol}
      precision={pricePrecision(instrument)}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
    />
  )
}

function DeltaLadder({
  liveOnly,
  ctx,
  source,
  symbol,
  precision,
  tick,
  price,
}: {
  liveOnly: boolean
  ctx: PanelContext
  source: string
  symbol: string
  precision: number
  tick: number
  price: number | null
}) {
  const { t } = useLingui()
  useDisplayZone()
  const { settings, instance } = ctx
  const [status, setStatus] = useState<BookDeltaStatus>({
    type: 'status',
    ready: false,
    live: false,
    history: 'loading',
    covered: true,
  })
  const grouping = resolveGrouping(tick, price, Number(settings.grouping))
  const colors = followTheme(settings)
  const view = (element: HTMLElement): BookDeltaView => ({
    liveOnly,
    shared: settings.deltaScope === 'shared',
    period: period(settings.period),
    units: settings.units === 'usd' ? 'usd' : 'base',
    tick: grouping.tick,
    step: grouping.step,
    depth: historyDepth(price, grouping.tick * grouping.step),
    decimals: priceDecimals(tick, precision, grouping.step),
    lastDecimals: Math.max(priceDecimals(tick, precision, grouping.step), 2),
    palette: readBookDeltaPalette(element, String(colors.deltaUpColor ?? ''), String(colors.deltaDownColor ?? '')),
    font: canvasFont(element, 13, 'sans'),
    nowLabel: t`现在`,
  })

  let overlay = null
  if (!status.ready) overlay = <PanelState tag={t`加载中`} title={t`正在等订单簿`} />
  else if (status.history === 'error')
    overlay = (
      <PanelErrorState tag={t`出错`} title={t`没要到订单簿历史，过一会儿再要`}>
        <p>{status.message && textOf(status.message)}</p>
      </PanelErrorState>
    )
  else if (status.history === 'missing')
    overlay = (
      <PanelState tag={t`没有记录`} title={t`时段起点没有订单簿记录`}>
        <p>{status.message && textOf(status.message)}</p>
      </PanelState>
    )
  else if (status.history === 'loading') overlay = <PanelState tag={t`加载中`} title={t`正在取时段起点的订单簿`} />
  else if (status.empty === 'no-baseline')
    overlay = <PanelState tag={t`等待行情`} title={t`两次盘口没有共同挂单价位`} />
  else if (status.empty === 'unchanged') overlay = <PanelState tag={t`暂无变化`} title={t`共同价位的挂单量尚未变化`} />

  return (
    <div className="kc-book-delta">
      <div className="kc-book-delta-head">
        <span className="kc-book-delta-col is-price" style={{ width: PRICE_WIDTH }}>
          {t`价格`}
        </span>
        <span className="kc-book-delta-col" title={t({ message: '挂单比时段起点多了', context: 'tooltip' })}>
          {t`新增`}
        </span>
        <span
          className="kc-book-delta-col"
          title={t({ message: '挂单比时段起点少了：撤单、被成交吃掉的都算在里面', context: 'tooltip' })}
        >
          {t`减少`}
        </span>
      </div>
      {status.since != null && (
        <div className="kc-canvas-table-status" role="status">
          {t`实时累计 · 自 ${formatHourMinute(status.since)} 起`}
        </div>
      )}
      {status.history === 'ready' && !status.covered && !status.empty && (
        <div className="kc-canvas-table-status" role="status">
          {t`开始时订单簿没铺到现价附近，淡色价位变没变不知道，选个短一点的时段试试`}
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
        label={t`${symbol} 订单簿 Delta：每个价位挂单比开始时多了还是少了，点一行看分段变化，滚轮看远处价位`}
        title={status.live ? undefined : t({ message: '实时订单簿未连上', context: 'tooltip' })}
      >
        {overlay}
      </PaintSurface>
    </div>
  )
}
