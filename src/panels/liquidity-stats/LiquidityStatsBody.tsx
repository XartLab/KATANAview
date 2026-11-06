import { useState } from 'react'
import { bandGrouping } from '../kit/book-band'
import { PaintSurface } from '../kit/PaintSurface'
import { missingReason } from '../kit/missing-reason'
import { PanelState } from '../../ui/PanelState'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import { readStatsPalette } from '../kit/stats-chart'
import { compactParts, formatCompact } from '../kit/quantity-format'
import { formatDayMinute } from '../kit/time-format'
import { StatsHeader } from '../../ui/StatsHeader'
import type { PanelContext } from '../kit/types'
import { LIQUIDITY_STATS_PAINTER, type LiquidityStatsStatus, type LiquidityStatsView } from './liquidity-stats-painter'

// 流动性统计主体（主线程这一半）：头部的读数是 DOM，图交给画图 Worker 画，盘口与盘口历史也在 Worker 里收
// （liquidity-stats-painter.ts）。这里按品种的价格定向数据源要历史时的档宽。

const HINT =
  '离中间价 ±2.5% 以内的限价单（美元）。不指着图：现在的盘口，跟上一个 30 分钟的平均比；指着图：那 30 分钟里每分钟一本的平均，跟前 30 分钟比。'

export function LiquidityStatsBody({ ctx }: { ctx: PanelContext }) {
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle="选择一个品种看它 24 小时的挂单"
        offline="流动性统计不显示任何数字"
      />
    )
  const { feed, source, symbol, instrument, quote } = resolved
  if (!feed.subscribeDepth || !feed.getDepthHistory) {
    const why = missingReason(source, 'depth', 'depthHistory')
    return (
      <PanelState tag="不支持" title="这个数据源不提供盘口历史">
        <p>流动性统计要实时盘口，加上最近 24 小时每分钟的盘口。</p>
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
  const [status, setStatus] = useState<LiquidityStatsStatus>({ type: 'status', state: 'loading', readout: null })
  const view = (element: HTMLElement): LiquidityStatsView => ({
    palette: readStatsPalette(element),
    ...bandGrouping(price, tick),
  })
  const { readout } = status

  let overlay = null
  if (status.state === 'loading') overlay = <PanelState tag="加载中" title="正在取 24 小时的盘口" />
  else if (status.state === 'missing')
    overlay = (
      <PanelState tag="没有记录" title="数据源这 24 小时没有盘口记录">
        <p>{status.message}</p>
      </PanelState>
    )
  else if (status.state === 'error')
    overlay = (
      <PanelState tag="出错" title="没要到盘口历史，过一会儿再要">
        <p>{status.message}</p>
      </PanelState>
    )

  return (
    <div className="kc-stats">
      <StatsHeader
        label={readout?.time ? formatDayMinute(readout.time) : '盘口流动性'}
        hint={HINT}
        value={readout?.total != null ? compactParts(readout.total) : null}
        change={readout?.change ?? null}
        sides={[
          { label: '买盘', value: readout?.bid != null ? formatCompact(readout.bid) : null, tone: 'up' },
          { label: '卖盘', value: readout?.ask != null ? formatCompact(readout.ask) : null, tone: 'down' },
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
        label={`${symbol} 流动性统计：最近 24 小时每 30 分钟离中间价 2.5% 以内的买、卖挂单额，指着图看某 30 分钟`}
      >
        {overlay}
      </PaintSurface>
    </div>
  )
}
