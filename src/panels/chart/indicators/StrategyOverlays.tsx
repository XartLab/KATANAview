// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { tickSizeOf } from '@katanaview/market/rules'
import { useMemo } from 'react'
import type { PanelContext } from '../../kit/types'
import type { PriceGrid } from '../shared'
import { PineStrategyOverlay } from './PineStrategyOverlay'
import { StrategyOverlay } from './StrategyOverlay'
import { pineStrategyLayers, strategyLayers } from './strategy-overlay'
import { useBacktestBars } from './use-backtest-bars'

/** 图上的策略回测：脚本和 Pine 两路用同一段固定区间的 K 线。 */
export function StrategyOverlays(props: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  grid: PriceGrid | null
}) {
  const { api, ctx, symbol, grid } = props
  const layers = ctx.instance.config.layers
  const wanted = useMemo(() => strategyLayers(layers).length + pineStrategyLayers(layers).length > 0, [layers])
  const feed = useBacktestBars(api, ctx, symbol, wanted)
  return (
    <>
      <StrategyOverlay {...props} feed={feed} />
      <PineStrategyOverlay api={api} ctx={ctx} symbol={symbol} tick={grid ? tickSizeOf(grid) : 0} feed={feed} />
    </>
  )
}
