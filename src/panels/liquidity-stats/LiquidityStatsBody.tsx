import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { readStatsPalette } from '../kit/stats-chart'
import { StatsHeader } from '../kit/StatsHeader'
import { formatDayMinute } from '../kit/time-format'
import type { PanelContext } from '../kit/types'
import { bandGrouping } from './liquidity-stats-model'
import { LIQUIDITY_STATS_PAINTER, type LiquidityStatsStatus, type LiquidityStatsView } from './liquidity-stats-painter'

// 流动性统计主体（主线程这一半）：头部的读数是 DOM，图交给画图 Worker 画，盘口与盘口历史也在 Worker 里收
// （liquidity-stats-painter.ts）。这里按品种的价格定向数据源要历史时的档宽。

const HINT = '离中间价 ±2.5% 以内的限价单（美元）。不指着图：现在的盘口，跟上一个 30 分钟的平均比；指着图：那 30 分钟里每分钟一本的平均，跟前 30 分钟比。'

export function LiquidityStatsBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  const feed = source?.feed() ?? null
  const directory = useDirectory(feed ? connections : [])
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它 24 小时的挂单" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (feed === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，流动性统计不显示任何数字。</p>
    </PanelState>
  }
  if (!feed.subscribeDepth || !feed.getDepthHistory) {
    return <PanelState tag="不支持" title="这个数据源不提供盘口历史"><p>流动性统计要实时盘口，加上最近 24 小时每分钟的盘口。</p></PanelState>
  }
  const instrument = directory?.byRef.get(symbol)
  if (!instrument) return <PanelState tag="加载中" title="正在取品种信息" />
  return <LiquidityStats key={symbol} source={source!.id} symbol={symbol} tick={10 ** -instrument.precision} price={directory?.quotes.get(symbol)?.last ?? null} />
}

function LiquidityStats({ source, symbol, tick, price }: { source: string; symbol: string; tick: number; price: number | null }) {
  const [status, setStatus] = useState<LiquidityStatsStatus>({ type: 'status', state: 'loading', readout: null })
  const view = (element: HTMLElement): LiquidityStatsView => ({ palette: readStatsPalette(element), ...bandGrouping(price, tick) })
  const { readout } = status

  let overlay = null
  if (status.state === 'loading') overlay = <PanelState tag="加载中" title="正在取 24 小时的盘口" />
  else if (status.state === 'missing') overlay = <PanelState tag="没有记录" title="数据源这 24 小时没有盘口记录"><p>{status.message}</p></PanelState>
  else if (status.state === 'error') overlay = <PanelState tag="出错" title="没要到盘口历史，过一会儿再要"><p>{status.message}</p></PanelState>

  return <div className="kc-stats">
    <StatsHeader
      label={readout?.time ? formatDayMinute(readout.time) : '盘口流动性'} hint={HINT}
      value={readout?.total ?? null} change={readout?.change ?? null}
      sides={[{ label: '买盘', value: readout?.bid ?? null, tone: 'up' }, { label: '卖盘', value: readout?.ask ?? null, tone: 'down' }]}
    />
    <PaintSurface
      kind={LIQUIDITY_STATS_PAINTER} source={source} symbol={symbol} view={view} pointer
      onStatus={(next) => setStatus(next as LiquidityStatsStatus)}
      className="kc-stats-plot" canvasClassName="kc-stats-canvas"
      label={`${symbol} 流动性统计：最近 24 小时每 30 分钟离中间价 2.5% 以内的买、卖挂单额，指着图看某 30 分钟`}
    >
      {overlay}
    </PaintSurface>
  </div>
}
