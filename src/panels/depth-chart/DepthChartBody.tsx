// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { DepthChart, LinkGroupProvider } from '@katana-ui/react/blocks'
import { decimalsOfTick } from '@katana-ui/react/quant/format'
import { pricePrecision } from '@katanaview/market/rules'
import { useRef, useState } from 'react'
import { canvasFont } from '../kit/paint/canvas-font'
import type { PaintHandle } from '../kit/paint/paint-client'
import { priceDecimals } from '../kit/toolbar/grouping'
import { missingReason } from '../kit/market/missing-reason'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { useHoverPriceChannel, useKatanaHoverHub } from '../kit/use-hover-price'
import { PanelState } from '../kit/PanelState'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { formatQuantity } from '@katana-ui/react/quant'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { readDepthPalette } from './depth-chart-draw'
import { DEPTH_CHART_PAINTER, type DepthChartStatus, type DepthChartView } from './depth-chart-painter'
import './depth-chart.css'

// 两个视图共用同一个 Worker 订阅。专业模式由 Worker 画；精简模式只让它回传可见档位。

export function DepthChartBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const compact = ctx.settings.view !== 'professional'
  const instrument = resolved.state === 'ready' ? resolved.instrument : null
  // 数据源已将加密永续量换成基础币、A 股五档换成股；交易所期货保留张数，不能再乘合约面值。
  const unit =
    instrument?.category === 'crypto'
      ? instrument.base
      : instrument?.category === 'stocks'
        ? instrument.kind === 'fund'
          ? t`份`
          : t`股`
        : instrument?.category === 'futures' && instrument.product === 'future'
          ? t`张`
          : ''
  return (
    <div className="kc-depth">
      <div className="kc-depth-head kc-depth-controls">
        <ToggleGroup
          size="sm"
          aria-label={t`深度视图`}
          value={compact ? 'compact' : 'professional'}
          onValueChange={(value) => ctx.dispatch({ type: 'set', key: 'view', value })}
        >
          <ToggleGroupItem value="compact">{t`精简`}</ToggleGroupItem>
          <ToggleGroupItem value="professional">{t`专业`}</ToggleGroupItem>
        </ToggleGroup>
        {unit && (
          <span>
            {t`挂单量`} · {unit}
          </span>
        )}
      </div>
      <DepthSource ctx={ctx} resolved={resolved} compact={compact} />
    </div>
  )
}

function DepthSource({
  ctx,
  resolved,
  compact,
}: {
  ctx: PanelContext
  resolved: ReturnType<typeof useResolvedSymbol>
  compact: boolean
}) {
  const { t } = useLingui()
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
    <DepthPlot
      key={`${source.id}/${symbol}`}
      ctx={ctx}
      source={source.id}
      symbol={symbol}
      compact={compact}
      qtyStep={instrument.qtyStep}
      decimals={priceDecimals(instrument.tickSize, pricePrecision(instrument), 1)}
    />
  )
}

const WAITING: DepthChartStatus = { type: 'status', state: 'waiting', mid: null, bands: null, hover: null }

function DepthPlot({
  ctx,
  source,
  symbol,
  decimals,
  compact,
  qtyStep,
}: {
  ctx: PanelContext
  source: string
  symbol: string
  decimals: number
  compact: boolean
  qtyStep?: number
}) {
  const { t } = useLingui()
  const [status, setStatus] = useState<DepthChartStatus>(WAITING)
  const paintHandle = useRef<PaintHandle | null>(null)
  const lastLocalHover = useRef<number | null>(null)
  const linkedHover = useRef<number | null>(null)
  const { hub, dataLink } = useKatanaHoverHub(ctx, compact ? symbol : null)
  const publishProHover = useHoverPriceChannel(ctx, compact ? null : symbol, (price) => {
    linkedHover.current = price
    paintHandle.current?.input({ type: 'hoverPrice', price })
  })
  const view = (element: HTMLElement): DepthChartView => ({
    palette: readDepthPalette(element),
    font: canvasFont(element, 'caption', 'mono'),
    decimals,
    compact,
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
    <>
      {!compact && (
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
      )}
      <PaintSurface
        kind={DEPTH_CHART_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        pointer
        onHandle={(handle) => {
          paintHandle.current = handle
          if (handle && !compact && linkedHover.current !== null) {
            handle.input({ type: 'hoverPrice', price: linkedHover.current })
          }
        }}
        onStatus={(next) => {
          const parsed = next as DepthChartStatus
          if (parsed.type !== 'status') return
          if (!compact && !parsed.hoverExternal) {
            const nextPrice = parsed.hover?.price ?? null
            if (nextPrice !== lastLocalHover.current) {
              lastLocalHover.current = nextPrice
              publishProHover(nextPrice)
            }
          }
          setStatus(parsed)
        }}
        className={compact ? 'kc-depth-plot kc-depth-compact' : 'kc-depth-plot'}
        canvasClassName="kc-depth-canvas"
        label={t`${symbol} 深度曲线：中间价两边的累计挂单量，左边是买盘，右边是卖盘`}
      >
        {compact && status.levels && (
          <LinkGroupProvider hub={hub} dataLink={dataLink}>
            <DepthChart
              {...status.levels}
              height="fill"
              priceDecimals={decimals}
              sizeDecimals={
                qtyStep && qtyStep > 0
                  ? decimalsOfTick(qtyStep)
                  : Math.max(
                      0,
                      ...[...status.levels.bids, ...status.levels.asks].map(({ size }) => decimalsOfTick(size)),
                    )
              }
              labels={{
                chart: t`${symbol} 深度曲线`,
                bid: t`买盘`,
                ask: t`卖盘`,
                mid: t`中间价`,
                total: t`累计挂单量`,
                offset: t`距中间价`,
                empty: t`正在等订单簿`,
              }}
            />
          </LinkGroupProvider>
        )}
        {overlay}
      </PaintSurface>
      {!compact && (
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
      )}
    </>
  )
}
