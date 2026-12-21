// SPDX-License-Identifier: AGPL-3.0-only
import { marketStatusOf, type MarketStatus } from '@katanaview/market/market-status'
import { type Instrument } from '@katanaview/market/instruments'
import { useEffect, useState } from 'react'

/** 多久重算一次：状态在整分钟上变（11:30 午休），一秒一次，跨过边界时图例最多晚一秒。 */
const TICK_MS = 1000

/** 算出来的状态和它是哪个品种的（品种 id）。 */
type Computed = { ref: string; status: MarketStatus | null }

/**
 * 图例上的市场状态（#700）：按数据源的时钟（source.now，回放与测试车道拨的时间也走它）每秒重算一次 marketStatusOf。
 * clock 是 null（没连接、在回放里、数据源断着）时不算，是 null；品种的交易所没有规则、又不是 7×24 时也是 null（不猜）。
 * 换品种的那一次渲染，state 里还是上一个品种算的（effect 还没跑）：按品种 id 对上了才给，对不上就是 null，
 * 新品种算好以前那一格留空，不闪上一个品种的状态（#1255）。
 */
export function useMarketStatus(instrument: Instrument | null, clock: (() => number) | null): MarketStatus | null {
  const [computed, setComputed] = useState<Computed | null>(null)
  useEffect(() => {
    if (!instrument || !clock) return
    const { ref } = instrument
    const tick = () => {
      const status = marketStatusOf(instrument, clock())
      // 每秒都算，状态没变就留着原来那份，不多渲染一次。
      setComputed((current) => (current?.ref === ref && current.status === status ? current : { ref, status }))
    }
    tick()
    const timer = setInterval(tick, TICK_MS)
    return () => clearInterval(timer)
  }, [instrument, clock])
  return instrument && clock && computed?.ref === instrument.ref ? computed.status : null
}
