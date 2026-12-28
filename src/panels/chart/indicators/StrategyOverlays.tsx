// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { tickSizeOf } from '@katanaview/market/rules'
import { useEffect, useMemo } from 'react'
import { changeTesterView } from '../../kit/order/tester-view'
import { backtestSetup } from '../../kit/order/backtest-setup'
import type { PanelContext } from '../../kit/types'
import type { PriceGrid } from '../shared'
import { PineStrategyOverlay } from './PineStrategyOverlay'
import { StrategyOverlay } from './StrategyOverlay'
import { pineStrategyLayers, strategyLayers } from './strategy-overlay'
import { useBacktestBars } from './use-backtest-bars'
import { useBacktestFunding } from './use-backtest-funding'

/** 图上的策略回测：脚本和 Pine 两路用同一段固定区间的 K 线。 */
export function StrategyOverlays(props: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  grid: PriceGrid | null
}) {
  const { api, ctx, symbol, grid } = props
  useEffect(() => () => changeTesterView(ctx.instance.id, null), [ctx.instance.id])
  const layers = ctx.instance.config.layers
  const scripts = useMemo(() => strategyLayers(layers, true).length > 0, [layers])
  const wanted = useMemo(() => scripts || pineStrategyLayers(layers, true).length > 0, [scripts, layers])
  const feed = useBacktestBars(api, ctx, symbol, wanted)
  const costs = backtestSetup(ctx.settings).costs[symbol]
  // Pine 引擎算不了资金费，只有脚本策略时才取。
  const funding = useBacktestFunding(symbol, scripts ? feed.data : null, costs?.funding !== false)
  return (
    <>
      <StrategyOverlay {...props} feed={feed} costs={costs} funding={funding} />
      <PineStrategyOverlay api={api} ctx={ctx} symbol={symbol} tick={grid ? tickSizeOf(grid) : 0} feed={feed} />
    </>
  )
}
