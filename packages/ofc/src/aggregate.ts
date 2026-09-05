// aggregate.ts —— 足迹格 tick 聚合(Phase 1.1)。
//
// 对齐 tapedelta kline-orderbook-chart 的 tick-size aggregation:Footprint 单元格按
// 可配置的 tick 倍数合并成更粗的价格带。grouping=1 时行为与现状逐字节一致(N=1 即恒等);
// grouping=N 时把 N 个原始 tick 档合并为 span = tick*N 的桶——bid/ask 量求和、POC 取总量
// 最大的桶、丢弃空桶。价格轴/十字光标仍按原始 tick 定标,聚合只作用于单元格内容。
//
// 桶归属用整数 tick 索引判定(先 Math.round(price/tick) 归一到最接近的 tick 档,再按
// floor(idx/n)*n 分桶),避免对浮点价格直接做除法时踩 0.1/0.2 这类二进制边界
// (如 100.01/0.02 → 5000.4999… 的舍入漂移)。同一桶内所有档共享同一把 key,引擎侧
// POC 相等判断(lv.price === view.pocPrice)是同一 Map key 的恒等比较,不受浮点漂移影响。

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
  if (n <= 1 || !(tick > 0)) {
    return { levels: bar.levels, pocPrice: bar.pocPrice, pocVolume: bar.pocVolume }
  }

  const buckets = new Map<number, { bid: number; ask: number; trades?: number; dwellMs?: number }>()
  for (const lv of bar.levels) {
    const tickIdx = Math.round(lv.price / tick)
    const bucketIdx = Math.floor(tickIdx / n) * n
    const key = bucketIdx * tick
    const cur = buckets.get(key)
    if (cur) {
      cur.bid += lv.bidVolume
      cur.ask += lv.askVolume
      // trades 求和；dwell 只有时长没有时间戳，桶内取最大值近似"并集跨度"（CERE-328）
      if (lv.trades !== undefined) cur.trades = (cur.trades ?? 0) + lv.trades
      if (lv.dwellMs !== undefined) cur.dwellMs = Math.max(cur.dwellMs ?? 0, lv.dwellMs)
    } else {
      buckets.set(key, { bid: lv.bidVolume, ask: lv.askVolume, trades: lv.trades, dwellMs: lv.dwellMs })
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
    const out: FootprintLevel = { price, bidVolume: v.bid, askVolume: v.ask }
    if (v.trades !== undefined) out.trades = v.trades
    if (v.dwellMs !== undefined) out.dwellMs = v.dwellMs
    levels.push(out)
  }
  // 保持与输入 levels 相同的排序方向：宿主数据按价格从高到低（imbalance.ts 依赖相邻档方向），
  // 聚合输出必须沿用，否则下游判定会错位。Map 迭代序在单调输入下天然同向，这里按输入方向
  // 显式排一遍兜底（浮点 key 的极端非单调情形）。
  const descending = bar.levels.length > 1 && bar.levels[0].price >= bar.levels[bar.levels.length - 1].price
  levels.sort((a, b) => (descending ? b.price - a.price : a.price - b.price))

  return { levels, pocPrice, pocVolume }
}
