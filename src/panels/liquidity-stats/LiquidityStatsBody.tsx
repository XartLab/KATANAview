// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { textOf } from '../../i18n/text'
import { bandGrouping } from '../kit/paint/book-band'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { missingReason } from '../kit/market/missing-reason'
import { PanelErrorState } from '../kit/PanelErrorState'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import { readStatsPalette } from '../kit/table/stats-chart'
import { StatsHeader } from '../kit/table/StatsHeader'
import { formatDayMinute } from '../../time/format'
import type { PanelContext } from '../kit/types'
import { LIQUIDITY_STATS_PAINTER, type LiquidityStatsStatus, type LiquidityStatsView } from './liquidity-stats-painter'
import { useDisplayZone } from '../../time/use-display-zone'

// 流动性统计主体（主线程这一半）：头部的读数是 DOM，图交给画图 Worker 画，盘口与盘口历史也在 Worker 里收
// （liquidity-stats-painter.ts）。这里按品种的价格定向数据源要历史时的档宽。

export function LiquidityStatsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它 24 小时的挂单`}
        offline={t`流动性统计不显示任何数字`}
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.subscribeDepth || !feed.getDepthHistory) {
    const why = missingReason(source, 'depth', 'depthHistory')
    return (
      <PanelState tag={t`不支持`} title={t`这个数据源不提供订单簿历史`}>
        <p>{t`流动性统计要实时订单簿，加上最近 24 小时每分钟的订单簿。`}</p>
        {why && <p>{why}</p>}
      </PanelState>
    )
  }
  return (
    <LiquidityStats
      key={symbol}
      source={source.id}
      symbol={symbol}
      tick={instrument.tickSize}
      price={quote?.last ?? null}
    />
  )
}

function LiquidityStats({
  source,
  symbol,
  tick,
  price,
}: {
  source: string
  symbol: string
  tick: number
  price: number | null
}) {
  useDisplayZone()
  const { t } = useLingui()
  const [status, setStatus] = useState<LiquidityStatsStatus>({ type: 'status', state: 'loading', readout: null })
  const view = (element: HTMLElement): LiquidityStatsView => ({
    palette: readStatsPalette(element),
    ...bandGrouping(price, tick),
  })
  const { readout } = status

  let overlay = null
  if (status.state === 'loading') overlay = <PanelState tag={t`加载中`} title={t`正在取 24 小时的订单簿`} />
  else if (status.state === 'missing')
    overlay = (
      <PanelState tag={t`没有记录`} title={t`数据源这 24 小时没有订单簿记录`}>
        <p>{status.message && textOf(status.message)}</p>
      </PanelState>
    )
  else if (status.state === 'error')
    overlay = (
      <PanelErrorState tag={t`出错`} title={t`没要到订单簿历史，过一会儿再要`}>
        <p>{status.message && textOf(status.message)}</p>
      </PanelErrorState>
    )

  return (
    <div className="kc-stats">
      <StatsHeader
        label={readout?.time ? formatDayMinute(readout.time) : t`订单簿流动性`}
        hint={t({
          message: '离中间价 ±2.5% 以内的限价单：不指图时与上 30 分钟比，指图时与前 30 分钟比',
          context: 'tooltip',
        })}
        value={readout?.total ?? null}
        change={readout?.change ?? null}
        sides={[
          { label: t`买盘`, value: readout?.bid ?? null, tone: 'up' },
          { label: t`卖盘`, value: readout?.ask ?? null, tone: 'down' },
        ]}
      />
      <PaintSurface
        kind={LIQUIDITY_STATS_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        pointer
        onStatus={(next) => setStatus(next as LiquidityStatsStatus)}
        className="kc-stats-plot"
        canvasClassName="kc-stats-canvas"
        label={t`${symbol} 流动性：近 24 小时每 30 分钟离中间价 2.5% 以内买卖挂单额，在图中看某一段`}
      >
        {overlay}
      </PaintSurface>
    </div>
  )
}
