// 深度分布（Depth Profile）——累计 bid/ask 曲线（Phase 2.3，clean-room 自写实现）。
//
// 纯函数层：输入 [price, size][] 数组，输出按价格排序的逐档累计曲线，供 canvas 面板消费。
// 语义：买档曲线按价格升序（最外档 → 买一），累计量向买一方向递增；卖档曲线按价格降序
// （最外档 → 卖一），累计量向卖一方向递增。即曲线在盘口中心（best 价）达到该侧最大累计量，
// 这正是交易所深度图（depth chart）的标准形态：两侧在中间（价差附近）最高。
//
// 本模块纯数据：无颜色、无 React、无 Canvas。所有确定性逻辑都在这层，并配 vitest 单测。

export type DepthLevel = readonly [price: number, size: number]

export type DepthProfilePoint = {
  /** 该档真实价格（不推导、不做 mid ± tick 索引） */
  price: number
  /** 该档自身挂单量 */
  size: number
  /** 逐档累计量：向盘口中心累计（买侧：价格 ≥ 本档的买量之和；卖侧：价格 ≤ 本档的卖量之和） */
  cumulative: number
  /** 是否为该侧最优档（买一 / 卖一） */
  isBest: boolean
}

export type DepthProfile = {
  /** 买档曲线：按价格升序（最外档 → 买一），cumulative 向买一方向递增 */
  bids: DepthProfilePoint[]
  /** 卖档曲线：按价格降序（最外档 → 卖一），cumulative 向卖一方向递增 */
  asks: DepthProfilePoint[]
  bestBid: number | null
  bestAsk: number | null
  /** best 买一卖一中间价；缺一侧时退回另一侧最优价 */
  mid: number | null
  spread: number | null
  totalBid: number
  totalAsk: number
  /** 两侧最大累计量（纵轴上限） */
  maxCumulative: number
  maxLevels: number
}

/** 归一去重：过滤非法档、合并同价位。返回 price → size（已合并）。 */
function normalizeLevels(levels: readonly DepthLevel[]): Map<number, number> {
  const byPrice = new Map<number, number>()
  for (const level of levels) {
    const price = level[0]
    const size = level[1]
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size < 0) continue
    byPrice.set(price, (byPrice.get(price) ?? 0) + size)
  }
  return byPrice
}

/**
 * 构建累计深度曲线。
 *
 * @param bids 买档 [price, size][]（顺序无关，内部排序）
 * @param asks 卖档 [price, size][]（顺序无关，内部排序）
 * @param maxLevels 每侧档位上限（保留最靠近盘口的 N 档，即最优档优先）
 */
export function buildDepthProfile(
  bidsInput: readonly DepthLevel[],
  asksInput: readonly DepthLevel[],
  maxLevels = 20,
): DepthProfile {
  const max = Math.max(1, Math.floor(maxLevels))
  const bidMap = normalizeLevels(bidsInput)
  const askMap = normalizeLevels(asksInput)

  // 每侧档位按价格排序，best 在前；截断到 maxLevels（保留最优档）。
  const bidPrices = [...bidMap.keys()].sort((a, b) => b - a).slice(0, max)
  const askPrices = [...askMap.keys()].sort((a, b) => a - b).slice(0, max)

  const bestBid = bidPrices[0] ?? null
  const bestAsk = askPrices[0] ?? null

  // 买档：从最低价向买一（最高买价）累加 → 升序数组，cumulative 递增。
  let bidRun = 0
  const bids: DepthProfilePoint[] = []
  for (const price of [...bidPrices].sort((a, b) => a - b)) {
    const size = bidMap.get(price) ?? 0
    bidRun += size
    bids.push({ price, size, cumulative: bidRun, isBest: price === bestBid })
  }

  // 卖档：从最高价向卖一（最低卖价）累加 → 降序数组，cumulative 递增。
  let askRun = 0
  const asks: DepthProfilePoint[] = []
  for (const price of [...askPrices].sort((a, b) => b - a)) {
    const size = askMap.get(price) ?? 0
    askRun += size
    asks.push({ price, size, cumulative: askRun, isBest: price === bestAsk })
  }

  const totalBid = bidRun
  const totalAsk = askRun
  const mid =
    bestBid !== null && bestAsk !== null
      ? (bestBid + bestAsk) / 2
      : bestBid ?? bestAsk ?? null
  const spread = bestBid !== null && bestAsk !== null ? +(bestAsk - bestBid).toFixed(6) : null

  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    mid,
    spread,
    totalBid,
    totalAsk,
    maxCumulative: Math.max(totalBid, totalAsk),
    maxLevels: max,
  }
}

/** 在给定价格处读取（线性插值）买卖两侧的累计量——UI 十字线消费；纯函数。 */
export function cumulativeAtDepth(profile: DepthProfile, price: number): { bid: number; ask: number } {
  return {
    bid: interpolateSide(profile.bids, price, profile.totalBid, 'asc'),
    ask: interpolateSide(profile.asks, price, profile.totalAsk, 'desc'),
  }
}

function interpolateSide(
  points: DepthProfilePoint[],
  price: number,
  maxCum: number,
  order: 'asc' | 'desc',
): number {
  const n = points.length
  if (n === 0) return 0
  const first = points[0]
  const last = points[n - 1]

  if (order === 'asc') {
    // 买档：价格升序，累计量升序；两侧钳制到首尾累计。
    if (price <= first.price) return first.cumulative
    if (price >= last.price) return maxCum
    for (let i = 0; i < n - 1; i++) {
      const lo = points[i]
      const hi = points[i + 1]
      if (price >= lo.price && price <= hi.price) {
        const span = hi.price - lo.price
        if (span <= 0) return lo.cumulative
        const t = (price - lo.price) / span
        return lo.cumulative + (hi.cumulative - lo.cumulative) * t
      }
    }
    return last.cumulative
  }

  // 卖档：价格降序（高 → 低/best），累计量升序。
  if (price >= first.price) return first.cumulative
  if (price <= last.price) return maxCum
  for (let i = 0; i < n - 1; i++) {
    const hi = points[i]
    const lo = points[i + 1]
    if (price <= hi.price && price >= lo.price) {
      const span = hi.price - lo.price
      if (span <= 0) return hi.cumulative
      const t = (hi.price - price) / span
      return hi.cumulative + (lo.cumulative - hi.cumulative) * t
    }
  }
  return last.cumulative
}
