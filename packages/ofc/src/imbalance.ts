// imbalance.ts —— Footprint 失衡圆点(Phase 1.2)。
//
// 对齐宿主 lib/footprint-modes.ts 的 computeImbalances 判定语义（对角线法），并补 horizontal 法
// 与跨 bar 的 max-age 窗口：引擎 draw() 对可见窗口调用 computeImbalanceDots，在足迹格之后、
// 大单气泡之前渲染圆点。纯函数，不 import 宿主 lib/；levels 顺序自适应（宿主数据按价格从高到低，
// 引擎渲染路径也可能拿到升序——见 aggregate.ts 同款处理）。
//
// 判定规则（对齐 footprint.md「E. Bid/Ask Imbalance」）：
//   - diagonal（对角线，ATAS 经典）：本档 ask vs 更低价相邻档的 bid（buy）、本档 bid vs 更高价
//     相邻档的 ask（sell）。相邻档 = 价格序列中紧邻的一档（±1 tick）。
//   - horizontal（同档）：本档 ask vs 本档 bid（ask ≥ bid×ratio → buy，bid ≥ ask×ratio → sell；buy = askVolume 主动买占优，与 diagonal 同向）。
//   - 比值 ≥ ratio 即命中（≥，非 >）；分母为 0 时若 ignoreZeroValues=true 直接跳过（避免除零/无穷误判）。
//   - volumeFilter：某档双边量之和低于该值不参与判定；minimumDifference：绝对差值（分子-分母）
//     低于该值不触发（避免小额噪音）。
//   - stacked：同侧连续 ≥ stackedMinCount 档（数组相邻 = 价格相邻）判定为叠加。
//   - max-age：距最新 bar 超过 maxAge 根的 bar 不产生圆点（0 = 仅最新 bar）。

import type { FootprintBar, FootprintLevel } from './types'

export type ImbalanceMethod = 'diagonal' | 'horizontal'
export type ImbalanceSide = 'buy' | 'sell'

export type ImbalanceDot = {
  /** 所属 bar 时间戳（s） */
  barTime: number
  price: number
  side: ImbalanceSide
  /** 触发判定时的比值（≥ ratio） */
  ratio: number
  /** 是否属于连续失衡叠加（同侧连续 ≥ stackedMinCount 档） */
  isStacked: boolean
}

export type ImbalanceOptions = {
  method: ImbalanceMethod
  /** 失衡阈值比例：某档量 ≥ 对侧量 × ratio 视为失衡 */
  ratio: number
  /** 连续失衡叠加所需的最小连续档数 */
  stackedMinCount: number
  /** 距最新 bar 多少根以内的 bar 才产生圆点（0 = 仅最新 bar） */
  maxAge: number
  /** 分母为 0 时跳过该档（避免除零误判），默认 true */
  ignoreZeroValues?: boolean
  /** 某档双边量之和低于该值不参与判定，默认 0 */
  volumeFilter?: number
  /** 绝对差值（分子−分母）低于该值不触发，默认 0 */
  minimumDifference?: number
}

const DEFAULT_IMBALANCE_OPTIONS: Required<ImbalanceOptions> = {
  method: 'diagonal',
  ratio: 3.0,
  stackedMinCount: 3,
  maxAge: 100,
  ignoreZeroValues: true,
  volumeFilter: 0,
  minimumDifference: 0,
}

export function resolveImbalanceOptions(opts?: Partial<ImbalanceOptions>): Required<ImbalanceOptions> {
  return { ...DEFAULT_IMBALANCE_OPTIONS, ...opts }
}

/** 判 levels 是否为价格从高到低（宿主 orderflow-data 约定）；空/单档按降序处理（对角比较无邻居即无命中） */
function isDescending(levels: FootprintLevel[]): boolean {
  return levels.length < 2 || levels[0].price >= levels[levels.length - 1].price
}

export type LevelImbalance = {
  price: number
  side: ImbalanceSide
  ratio: number
  isStacked: boolean
}

/**
 * 单 bar 逐档失衡判定（纯函数）。返回按价格排列的失衡档；数组内相邻即价格相邻（供 stacked 判定）。
 * @param levels 支持任意排序方向（高→低或低→高），内部自适应。
 * @param opts   可省略的选项，缺省落 DEFAULT_IMBALANCE_OPTIONS。
 */
export function computeBarImbalances(levels: FootprintLevel[], opts?: Partial<ImbalanceOptions>): LevelImbalance[] {
  const o = resolveImbalanceOptions(opts)
  const desc = isDescending(levels)
  const raw: Array<{ price: number; side: ImbalanceSide | 'none'; ratio: number; isStacked: boolean }> = []

  for (let i = 0; i < levels.length; i++) {
    const lv = levels[i]
    if (lv.bidVolume + lv.askVolume < o.volumeFilter) {
      raw.push({ price: lv.price, side: 'none', ratio: 0, isStacked: false })
      continue
    }
    // 相邻档：below = 更低价，above = 更高价（顺序无关的方向索引）
    const below = levels[i + (desc ? 1 : -1)]
    const above = levels[i - (desc ? 1 : -1)]

    const ratioOf = (num: number, denom: number): number => {
      if (o.ignoreZeroValues && denom === 0) return 0
      if (num - denom < o.minimumDifference) return 0
      return denom === 0 ? (num > 0 ? Infinity : 0) : num / denom
    }

    let hit: { side: ImbalanceSide; ratio: number } | null = null
    if (o.method === 'horizontal') {
      // 同档：askVolume（主动买）≥ bidVolume × ratio → buy；bidVolume（主动卖）≥ askVolume × ratio → sell。
      // CERE-344 起与 diagonal 及 footprint 色板"buy = ask 列"的约定一致（此前 buy/sell 标反，tint 会落到对侧条上）。
      const rBuy = ratioOf(lv.askVolume, lv.bidVolume)
      if (rBuy >= o.ratio) hit = { side: 'buy', ratio: rBuy }
      else {
        const rSell = ratioOf(lv.bidVolume, lv.askVolume)
        if (rSell >= o.ratio) hit = { side: 'sell', ratio: rSell }
      }
    } else {
      // diagonal（对齐宿主 computeImbalances）：buy = 本档 ask vs 更低价相邻档 bid；
      // sell = 本档 bid vs 更高价相邻档 ask。
      if (below) {
        const r = ratioOf(lv.askVolume, below.bidVolume)
        if (r >= o.ratio) hit = { side: 'buy', ratio: r }
      }
      if (!hit && above) {
        const r = ratioOf(lv.bidVolume, above.askVolume)
        if (r >= o.ratio) hit = { side: 'sell', ratio: r }
      }
    }
    raw.push({ price: lv.price, side: hit?.side ?? 'none', ratio: hit?.ratio ?? 0, isStacked: false })
  }

  // stacked：同侧连续 ≥ stackedMinCount 档（数组相邻 = 价格相邻）
  const stackedMin = Math.max(1, Math.round(o.stackedMinCount))
  let runStart = 0
  for (let i = 1; i <= raw.length; i++) {
    const sameRun = i < raw.length && raw[i].side !== 'none' && raw[i].side === raw[runStart].side
    if (!sameRun) {
      const runLen = i - runStart
      if (raw[runStart].side !== 'none' && runLen >= stackedMin) {
        for (let j = runStart; j < i; j++) raw[j].isStacked = true
      }
      runStart = i
    }
  }

  return raw
    .filter((r) => r.side !== 'none')
    .map((r) => ({ price: r.price, side: r.side as ImbalanceSide, ratio: r.ratio, isStacked: r.isStacked }))
}

/**
 * 跨 bar 的失衡圆点计算（纯函数）。对 bars 中距最新 bar ≤ maxAge 根以内的 bar 逐档判定，
 * 产出 (barTime, price, side, ratio, isStacked) 圆点列表。引擎按可见窗口调用，随后渲染。
 */
export function computeImbalanceDots(bars: FootprintBar[], opts?: Partial<ImbalanceOptions>): ImbalanceDot[] {
  const o = resolveImbalanceOptions(opts)
  if (!bars.length) return []
  const maxAge = Math.max(0, Math.round(o.maxAge))
  const dots: ImbalanceDot[] = []
  for (let i = 0; i < bars.length; i++) {
    if (bars.length - 1 - i > maxAge) continue
    for (const im of computeBarImbalances(bars[i].levels, o)) {
      dots.push({ barTime: bars[i].time, price: im.price, side: im.side, ratio: im.ratio, isStacked: im.isStacked })
    }
  }
  return dots
}
