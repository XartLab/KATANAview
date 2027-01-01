// SPDX-License-Identifier: AGPL-3.0-only
import { translateText } from '../../i18n/translate-message'
import { pricePrecision } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { useNow } from '../../ui/use-now'
import { AssetIcon } from '../../ui/AssetIcon'
import { VenueLogo } from '../../ui/VenueLogo'
import { BAND, bandGrouping } from '../kit/paint/book-band'
import { spanText } from '../kit/order/recorded-text'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelErrorState } from '../kit/PanelErrorState'
import { PanelState } from '../kit/PanelState'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import { formatTime } from '../../time/format'
import type { PanelContext } from '../kit/types'
import { LABEL_HEIGHT, TPS_HEIGHT } from './market-stats-draw'
import { MARKET_STATS_PAINTER, type MarketStatsStatus, type MarketStatsView } from './market-stats-painter'
import { ShareBar } from './ShareBar'
import { useDisplayZone } from '../../time/use-display-zone'

// 市场统计主体（主线程这一半）：头部（品种、交易所、最新价、TPS）与两段的标题、比例条是 DOM，三条小折线交给画图 Worker 画
// （market-stats-painter.ts）。标题行叠在画布上，位置用跟画布同样的数（TPS_HEIGHT、LABEL_HEIGHT，两段平分剩下的）。

export function MarketStatsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的成交与订单簿`}
        offline={t`市场统计不显示任何数字`}
      />
    )
  const { feed, source, symbol, instrument } = resolved
  if (!feed.subscribeTrades || !feed.getTrades || !feed.subscribeDepth) {
    const why = missingReason(source, 'trades', 'depth')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供逐笔或订单簿`} actions={<ChangeSymbolButton ctx={ctx} />}>
        <p>{t`市场统计要逐笔成交与实时订单簿。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <MarketStats
      key={symbol}
      source={source.id}
      symbol={symbol}
      base={instrument.base}
      quote={instrument.quote}
      precision={pricePrecision(instrument)}
      tick={instrument.tickSize}
      price={resolved.quote?.last ?? null}
      depthHistory={feed.getDepthHistory !== undefined}
    />
  )
}

type Props = {
  source: string
  symbol: string
  base: string
  quote: string
  precision: number
  tick: number
  price: number | null
  /** 数据源有历史订单簿；没有的，深度的折线从打开面板起攒。 */
  depthHistory: boolean
}

function MarketStats({ source, symbol, base, quote, precision, tick, price, depthHistory }: Props) {
  useDisplayZone()
  const { t } = useLingui()
  const now = useNow(30_000)
  const [status, setStatus] = useState<MarketStatsStatus>({
    type: 'status',
    state: 'loading',
    readout: { time: null, price: null, tps: null, depth: null, flow: null },
    reach: BAND,
    flowSince: null,
  })
  const view = (element: HTMLElement): MarketStatsView => {
    const style = getComputedStyle(element)
    const css = (name: string) => style.getPropertyValue(name).trim()
    return {
      palette: {
        up: css('--pnl-up'),
        down: css('--pnl-down'),
        guide: css('--ink-400'),
        background: css('--kc-surface'),
      },
      ...bandGrouping(price, tick),
    }
  }
  const venue = parseSymbolRef(symbol)?.venue ?? null
  const { readout } = status
  const at = readout.time === null ? null : formatTime(readout.time)

  // 订单簿够不到 ±2.5% 的写实际多宽；24 小时的成交还没补满就写补到了哪儿。
  const reach = status.reach >= BAND ? '2.5' : (status.reach * 100).toFixed(2)
  const depthLabel = depthHistory ? t`订单簿深度 · ±${reach}%` : t`订单簿深度 · ±${reach}% · 从打开起`
  const filled = status.flowSince === null ? null : spanText(now - status.flowSince)
  const flowLabel = filled === null ? t`成交流 · 24 小时` : t`成交流 · 24 小时（逐笔才补到 ${filled}前）`

  let overlay = null
  if (status.state === 'loading') overlay = <PanelState tag={t`加载中`} title={t`正在取最近的成交与订单簿`} />
  else if (status.state === 'error')
    overlay = <PanelErrorState tag={t`出错`} title={t`没取到成交或订单簿，过一会儿再取`} detail={status.message} />

  return (
    <div className="kc-market">
      <div className="kc-market-head">
        <AssetIcon base={base} size={28} />
        <div className="kc-market-id">
          <span className="kc-market-pair">
            <b>{base}</b>
            {quote}
          </span>
          {venue && (
            <span className="kc-market-venue">
              <VenueLogo venue={venue} size={14} />
              {translateText(venue.name)}
            </span>
          )}
        </div>
      </div>
      <div className="kc-market-quote">
        <span className="kc-market-price">{readout.price === null ? '—' : readout.price.toFixed(precision)}</span>
        <span className="kc-market-tps">
          <span className="kc-market-tps-label">{at ? `TPS · ${at}` : 'TPS'}</span>
          <span className="kc-market-tps-value">{readout.tps === null ? '—' : readout.tps.toFixed(1)}</span>
        </span>
      </div>
      <PaintSurface
        kind={MARKET_STATS_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        pointer
        onStatus={(next) => setStatus(next as MarketStatsStatus)}
        className="kc-market-plot"
        canvasClassName="kc-market-canvas"
        label={t`${symbol} 市场统计：近 15 分钟每 10 秒成交笔数、订单簿深度、主动买卖成交额，在图中看某刻`}
      >
        <div
          className="kc-market-rows"
          style={{ gridTemplateRows: `${TPS_HEIGHT}px ${LABEL_HEIGHT}px 1fr ${LABEL_HEIGHT}px 1fr` }}
        >
          <span />
          <div className="kc-market-row">
            <span className="kc-market-section">{at ? t`订单簿深度 · ${at}` : depthLabel}</span>
            <ShareBar
              left={readout.depth?.bid ?? null}
              right={readout.depth?.ask ?? null}
              names={[t`买盘`, t`卖盘`]}
              label={t`订单簿深度`}
            />
          </div>
          <span />
          <div className="kc-market-row">
            <span className="kc-market-section">{at ? t`成交流 · ${at}` : flowLabel}</span>
            <ShareBar
              left={readout.flow?.buy ?? null}
              right={readout.flow?.sell ?? null}
              names={[t`主动买`, t`主动卖`]}
              label={t`成交流`}
            />
          </div>
          <span />
        </div>
        {overlay}
      </PaintSurface>
    </div>
  )
}
