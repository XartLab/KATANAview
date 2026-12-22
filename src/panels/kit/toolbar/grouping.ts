// SPDX-License-Identifier: AGPL-3.0-only
// 价位合并：DOM、热力图这些按价位排的面板共用。价格一律换成「第几个最小变动价位」的整数来算，免得浮点数在合并时对不齐。
// 档位与默认档照 OpenMarket 的 Order Book DOM（2026-10-06 读自其用户指南与文档截图）。

const STEPS = [1, 2, 5]

/** 可选档位默认最粗到价格的 1%；热力图的成交量场自动时按 K 线挑档，会比这粗，它放宽到 FIELD_GROUPING_SHARE。 */
export const GROUPING_SHARE = 0.01
export const FIELD_GROUPING_SHARE = 0.1

/** 可选的合并档位（以最小变动价位为单位）：1、2、5、10、20、50…，到价格的 share 为止。 */
export function groupingOptions(tick: number, price: number, share = GROUPING_SHARE): number[] {
  const limit = Math.max(1, (price * share) / tick)
  const out: number[] = []
  for (let scale = 1; scale <= limit; scale *= 10) {
    for (const step of STEPS) if (step * scale <= limit) out.push(step * scale)
  }
  return out
}

/**
 * 默认档位：最接近价格万分之一的那一档。OpenMarket 截图里 BTC 九万多时默认是 10 美元一档，正好在这附近；
 * 它的文档只说可选档位「随币价变化」，没给公式。
 */
export function defaultGrouping(options: readonly number[], tick: number, price: number): number {
  const target = (price * 0.0001) / tick
  let best = options[0] ?? 1
  for (const option of options)
    if (Math.abs(Math.log(option / target)) < Math.abs(Math.log(best / target))) best = option
  return best
}

/**
 * 这个品种现在用哪一档：设置里存的是「最小变动价位的倍数」，0 表示自动；存的档位不在当前可选里（换了品种）就用默认档。
 * tick 是品种的最小价位（品种目录的 tickSize）；价格用 24 小时行情的最新价，盘口一跳一跳时可选档位不跟着变。
 */
export function resolveGrouping(
  tick: number,
  price: number | null,
  setting: number,
  share = GROUPING_SHARE,
): { tick: number; options: number[]; step: number } {
  const options = price && price > 0 ? groupingOptions(tick, price, share) : [1]
  const step = options.includes(setting) ? setting : price && price > 0 ? defaultGrouping(options, tick, price) : 1
  return { tick, options, step }
}

/** 价位显示几位小数：合并后的一档是多少钱（step 个最小价位），就显示到那一位，不超过品种的价格精度。 */
export function priceDecimals(tick: number, precision: number, step: number): number {
  const size = Number((tick * step).toFixed(precision))
  for (let decimals = 0; decimals < precision; decimals++) if (Number(size.toFixed(decimals)) === size) return decimals
  return precision
}

/** 买单、主动卖往下归到档位（落在买方一侧），卖单、主动买往上归（落在卖方一侧）。 */
export const bidBucket = (ticks: number, step: number) => Math.floor(ticks / step)
export const askBucket = (ticks: number, step: number) => Math.ceil(ticks / step)

/** 一侧盘口按档位合并（价格 → 量），返回档位 → 量。 */
export function groupSide(
  levels: ReadonlyMap<number, number>,
  tick: number,
  step: number,
  side: 'bid' | 'ask',
): Map<number, number> {
  const bucket = side === 'bid' ? bidBucket : askBucket
  const out = new Map<number, number>()
  for (const [price, amount] of levels) {
    const index = bucket(Math.round(price / tick), step)
    out.set(index, (out.get(index) ?? 0) + amount)
  }
  return out
}
