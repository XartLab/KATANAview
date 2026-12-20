// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { useState } from 'react'
import { canvasFont } from '../kit/paint/canvas-font'
import { priceDecimals } from '../kit/toolbar/grouping'
import { missingReason } from '../kit/market/missing-reason'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { formatQuantity } from '@katana-ui/react/quant'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { readDepthPalette } from './depth-chart-draw'
import { DEPTH_CHART_PAINTER, type DepthChartStatus, type DepthChartView } from './depth-chart-painter'

// 深度曲线主体（主线程这一半）：头上一行（中间价；指着图时换成指针处的读数）和底部一行 bp 档位读数是 DOM，
// 曲线交给画图 Worker 画，盘口也在 Worker 里收（depth-chart-painter.ts）。

export function DepthChartBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的累计挂单量`}
        offline={t`深度曲线不显示任何挂单`}
      />
    )
  const { feed, source, symbol, instrument } = resolved
  if (!feed.subscribeDepth) {
    const why = missingReason(source, 'depth')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供实时订单簿`} actions={<ChangeSymbolButton ctx={ctx} />}>
        <p>{t`深度曲线要实时订单簿。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <DepthChart
      key={symbol}
      source={source.id}
      symbol={symbol}
      decimals={priceDecimals(instrument.tickSize, pricePrecision(instrument), 1)}
    />
  )
}

const WAITING: DepthChartStatus = { type: 'status', state: 'waiting', mid: null, bands: null, hover: null }

function DepthChart({ source, symbol, decimals }: { source: string; symbol: string; decimals: number }) {
  const { t } = useLingui()
  const [status, setStatus] = useState<DepthChartStatus>(WAITING)
  const view = (element: HTMLElement): DepthChartView => ({
    palette: readDepthPalette(element),
    font: canvasFont(element, 'caption', 'mono'),
    decimals,
  })
  const { hover } = status
  const bp = hover ? `${hover.bp >= 0 ? '+' : '−'}${Math.abs(hover.bp).toFixed(1)}` : ''

  let overlay = null
  if (status.state === 'waiting') overlay = <PanelState tag={t`加载中`} title={t`正在等订单簿`} />
  else if (status.state === 'offline') overlay = <PanelState tag={t`已断开`} title={t`实时订单簿未连上`} />
  else if (status.state === 'one-sided')
    overlay = (
      <PanelState tag={t`画不出来`} title={t`订单簿只有一边有挂单，算不出中间价`}>
        <p>{t`买盘和卖盘都有挂单时才画深度曲线。`}</p>
      </PanelState>
    )

  return (
    <div className="kc-depth">
      <div className="kc-depth-head">
        {hover ? (
          <span className="kc-depth-hover">
            <span className="kc-depth-value">{hover.price.toFixed(decimals)}</span>
            <span>{t`距中间价 ${bp} bp`}</span>
            <span className={hover.side === 'bid' ? 'is-bid' : 'is-ask'}>
              {hover.side === 'bid' ? t`买盘累计` : t`卖盘累计`} {formatQuantity(hover.cum, 'base')}
            </span>
          </span>
        ) : (
          <span className="kc-depth-mid">
            {t`中间价`}{' '}
            <span className="kc-depth-value">{status.mid === null ? '—' : status.mid.toFixed(decimals)}</span>
          </span>
        )}
      </div>
      <PaintSurface
        kind={DEPTH_CHART_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        pointer
        onStatus={(next) => {
          if ((next as DepthChartStatus).type === 'status') setStatus(next as DepthChartStatus)
        }}
        className="kc-depth-plot"
        canvasClassName="kc-depth-canvas"
        label={t`${symbol} 深度曲线：中间价两边的累计挂单量，左边买盘、右边卖盘，指着图看某个价位`}
      >
        {overlay}
      </PaintSurface>
      <dl className="kc-depth-foot">
        {(status.bands ?? []).map((band) => (
          <div key={band.band} className="kc-depth-band" data-band={band.band}>
            <dt>±{band.band} bp</dt>
            <dd className="is-bid" data-field="bid">
              <span className="kc-depth-label">{t`买量`}</span> <span>{formatQuantity(band.bid, 'base')}</span>
            </dd>
            <dd className="is-ask" data-field="ask">
              <span className="kc-depth-label">{t`卖量`}</span> <span>{formatQuantity(band.ask, 'base')}</span>
            </dd>
            <dd data-field="ratio">
              <span className="kc-depth-label">{t`买卖比`}</span>{' '}
              <span>{band.ratio === null ? '—' : `${band.ratio.toFixed(2)}×`}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
