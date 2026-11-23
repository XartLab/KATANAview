// SPDX-License-Identifier: AGPL-3.0-only
import { marketStatusOf, type MarketStatus } from '@katanaview/market/market-status'
import { type Instrument } from '@katanaview/market/instruments'
import { useEffect, useState } from 'react'

/** 多久重算一次：状态在整分钟上变（11:30 午休），一秒一次，跨过边界时图例最多晚一秒。 */
const TICK_MS = 1000

/**
 * 图例上的市场状态（#700）：按数据源的时钟（source.now，回放与测试车道拨的时间也走它）每秒重算一次 marketStatusOf。
 * clock 是 null（没连接、在回放里、数据源断着）时不算，是 null；品种的交易所没有规则、又不是 7×24 时也是 null（不猜）。
 */
export function useMarketStatus(instrument: Instrument | null, clock: (() => number) | null): MarketStatus | null {
  const [status, setStatus] = useState<MarketStatus | null>(null)
  useEffect(() => {
    if (!instrument || !clock) return
    const tick = () => setStatus(marketStatusOf(instrument, clock()))
    tick()
    const timer = setInterval(tick, TICK_MS)
    return () => clearInterval(timer)
  }, [instrument, clock])
  return instrument && clock ? status : null
}
