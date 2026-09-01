// aggregate.ts —— 足迹格 tick 聚合(Phase 1.1)。
//
// 对齐 tapedelta kline-orderbook-chart 的 tick-size aggregation:Footprint 单元格按
// 可配置的 tick 倍数合并成更粗的价格带。grouping=1 时行为与现状逐字节一致(N=1 即恒等);
// grouping=N 时把 N 个原始 tick 档合并为 span = tick*N 的桶——bid/ask 量求和、桶内 POC
// 取总量最大的桶心、丢弃空桶。价格轴/十字光标仍按原始 tick 定标,聚合只作用于单元格内容。
//
// 纯函数,无 canvas/状态依赖:引擎侧按 (bar.time, grouping, tick) 做 LRU 缓存,draw() 消费
// 聚合后的视图;轴仍走原始 tick。

import type { FootprintBar, FootprintLevel } from './types'

/** 单根 bar 的"足迹视图"：grouping=1 时即原始 bar 本身；>1 时是聚合后的档位 + 桶内 POC。 */
export type FootprintView = {
  levels: FootprintLevel[]
  /** 聚合视图的 POC：grouping=1 取 bar.pocPrice；>1 取总量最大的桶心 */
  pocPrice: number
  /** 聚合视图的 POC 量：grouping=1 取 bar.pocVolume；>1 取该桶的 bid+ask 总量 */
  pocVolume: number
}

/**
 * 按 tick 倍数合并足迹档位。grouping<=1 恒等返回原始 levels 引用(零拷贝,与现状逐字节一致)。
 * @param bar     原始足迹 bar
 * @param tick    价格最小档（轴定标粒度）
 * @param grouping 每格合并的 tick 数；<=1 时视为 1
 */
export function groupFootprintLevels(bar: FootprintBar, tick: number, grouping: number): FootprintView {
  const n = Math.max(1, Math.round(grouping))
  if (n <= 1) {
    return { levels: bar.levels, pocPrice: bar.pocPrice, pocVolume: bar.pocVolume }
  }

  const span = tick * n
  const buckets = new Map<number, { bid: number; ask: number }>()
  for (const lv of bar.levels) {
    // 桶心 = 最接近的 span 倍数。`%` 运算对浮点 tick 不稳，用除法取整替代。
    const key = Math.round(lv.price / span) * span
    const cur = buckets.get(key)
    if (cur) {
      cur.bid += lv.bidVolume
      cur.ask += lv.askVolume
    } else {
      buckets.set(key, { bid: lv.bidVolume, ask: lv.askVolume })
    }
  }

  const levels: FootprintLevel[] = []
  let pocPrice = 0
  let pocVolume = 0
  for (const [price, v] of buckets) {
    const total = v.bid + v.ask
    if (total > pocVolume) {
      pocVolume = total
      pocPrice = price
    }
    levels.push({ price, bidVolume: v.bid, askVolume: v.ask })
  }
  // 与原始 levels 的升序约定一致（Map 迭代序是插入序，需显式排）
  levels.sort((a, b) => a.price - b.price)

  return { levels, pocPrice, pocVolume }
}
