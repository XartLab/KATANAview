import { PRICE_VOLUME, type PriceVolumes } from './types'

// 足迹（Footprint）的纯计算：价位明细并成行、失衡、POC、价值区、自动行高。画法在 render/footprint.ts。
// 照 ATAS 的 Footprint 设置（help.atas.net「Footprint settings」，2026-10-08 读）：
// - 失衡是斜对比：一行的主动买量跟下一行（低一档）的主动卖量比，一行的主动卖量跟上一行（高一档）的主动买量比；
//   比例、最小量、最小差值、忽略零值几项照它。
// - Scale：几个最小价位并成一行；Auto 按画面上一行有多高自己挑。

/** 并好的行，价格升序：price 是这一行最低的那个价位，四列分别是成交量、笔数、主动买量、主动卖量。 */
export type FootprintRows = { price: Float64Array; volume: Float64Array; trades: Float64Array; buy: Float64Array; sell: Float64Array }

/**
 * 价位明细按 group 个最小价位并成一行（行从 0 价位起对齐：第 k 行是 [k·group·tick, (k+1)·group·tick)）。
 * 没有成交的行不给，相邻两行之间可能隔着空行。
 */
export function footprintRows(levels: PriceVolumes, tick: number, group: number): FootprintRows {
  const { stride } = PRICE_VOLUME
  const keyOf = (at: number) => Math.floor(Math.round(levels[at] / tick) / group)
  // 价位明细按价格升序，行号也就不减：先数有几行，再直接往定长的数组里加（一天的柱有几十万个价位，不为每一行建对象）。
  let count = 0
  for (let at = 0, last = NaN; at < levels.length; at += stride) {
    const key = keyOf(at)
    if (key !== last) { count++; last = key }
  }
  const rows: FootprintRows = { price: new Float64Array(count), volume: new Float64Array(count), trades: new Float64Array(count), buy: new Float64Array(count), sell: new Float64Array(count) }
  const places = Math.max(0, -Math.floor(Math.log10(tick) - 1e-9)) + 2
  for (let at = 0, index = -1, last = NaN; at < levels.length; at += stride) {
    const key = keyOf(at)
    if (key !== last) { index++; last = key; rows.price[index] = Number((key * group * tick).toFixed(places)) }
    rows.volume[index] += levels[at + PRICE_VOLUME.volume]
    rows.trades[index] += levels[at + PRICE_VOLUME.trades]
    rows.buy[index] += levels[at + PRICE_VOLUME.buyVolume]
    rows.sell[index] += levels[at + PRICE_VOLUME.sellVolume]
  }
  return rows
}

export type ImbalanceRule = {
  /** 比例：1.5 是 150%。 */
  ratio: number
  /** 占优那一边至少多少量。 */
  minVolume: number
  /** 占优那一边至少比对面多多少。 */
  minDiff: number
  /** 对面是 0 时不算失衡（不然有成交就算）。 */
  ignoreZero: boolean
}

export const BUY_IMBALANCE = 1
export const SELL_IMBALANCE = 2

/**
 * 每一行的失衡（按位：BUY_IMBALANCE、SELL_IMBALANCE，一行可以两样都有）。斜对比照 ATAS：
 * 买方失衡：这一行的主动买 ≥ 比例 × 低一档那行的主动卖；卖方失衡：这一行的主动卖 ≥ 比例 × 高一档那行的主动买。
 * 「低一档」「高一档」是价格上紧挨着的行（隔着空行时对面是 0）。
 */
export function imbalances(rows: FootprintRows, tick: number, group: number, rule: ImbalanceRule): Uint8Array {
  const count = rows.price.length
  const out = new Uint8Array(count)
  const step = tick * group
  const adjacent = (index: number, other: number) => other >= 0 && other < count && Math.abs(Math.abs(rows.price[other] - rows.price[index]) - step) < step / 2
  const wins = (mine: number, theirs: number) =>
    mine > 0 && !(rule.ignoreZero && theirs === 0) && mine >= rule.ratio * theirs && mine >= rule.minVolume && mine - theirs >= rule.minDiff
  for (let index = 0; index < count; index++) {
    const below = adjacent(index, index - 1) ? rows.sell[index - 1] : 0
    const above = adjacent(index, index + 1) ? rows.buy[index + 1] : 0
    if (wins(rows.buy[index], below)) out[index] |= BUY_IMBALANCE
    if (wins(rows.sell[index], above)) out[index] |= SELL_IMBALANCE
  }
  return out
}

/** POC：成交量最大的行；并列的都算（照 ATAS，并列都高亮）。 */
export function pocRows(rows: FootprintRows): number[] {
  let max = 0
  for (const volume of rows.volume) max = Math.max(max, volume)
  if (max <= 0) return []
  const out: number[] = []
  rows.volume.forEach((volume, index) => { if (volume === max) out.push(index) })
  return out
}

/**
 * 价值区：从 POC（并列取最低那行）往两边扩，每次比上下各一行，量大的那边并进来（一样大先并上面），直到够 share（0.7 是 70%）。
 * 返回最低、最高那行的下标；没成交时是 null。
 */
export function valueArea(rows: FootprintRows, share: number): { low: number; high: number } | null {
  const poc = pocRows(rows)
  if (poc.length === 0) return null
  let total = 0
  for (const volume of rows.volume) total += volume
  let low = poc[0]
  let high = poc[0]
  let sum = rows.volume[low]
  while (sum < share * total && (low > 0 || high < rows.price.length - 1)) {
    const up = high < rows.price.length - 1 ? rows.volume[high + 1] : -1
    const down = low > 0 ? rows.volume[low - 1] : -1
    if (up >= down) sum += rows.volume[++high]
    else sum += rows.volume[--low]
  }
  return { low, high }
}

const NICE = [1, 2, 5]

/** 自动行高：一行至少 minPx 像素时，几个最小价位并一行（1、2、5、10、20、50…）。pxPerPrice 是价格轴一个价格单位多少像素。 */
export function autoGroup(tick: number, pxPerPrice: number, minPx: number): number {
  if (!(pxPerPrice > 0) || !(tick > 0)) return 1
  const need = minPx / (tick * pxPerPrice)
  for (let scale = 1; scale < 1e12; scale *= 10) for (const nice of NICE) if (nice * scale >= need) return nice * scale
  return 1e12
}

/** 一根柱在某个行高下的足迹：并好的行、失衡、POC、价值区，以及这根里各行最大的成交量、|Delta|、笔数、单边量（底色与轮廓按它们归一）。 */
export type BarFootprint = {
  rows: FootprintRows
  imbalance: Uint8Array
  poc: number[]
  valueArea: { low: number; high: number } | null
  maxVolume: number
  maxDelta: number
  maxTrades: number
  /** 主动买、主动卖里单边最大的量。 */
  maxSide: number
}

type Memo = { key: string; footprint: BarFootprint }
// 按柱对象记住算过的：柱是不可变的（实时那根每次更新都是新对象），同样的参数不重算。
const memo = new WeakMap<object, Memo>()

/** 一根柱的足迹（按柱对象与参数记住）。柱没有价位明细时是 null。 */
export function barFootprint(bar: { priceVolumes?: PriceVolumes }, tick: number, group: number, rule: ImbalanceRule | null, share: number | null): BarFootprint | null {
  const levels = bar.priceVolumes
  if (!levels) return null
  const key = `${tick}|${group}|${rule ? `${rule.ratio},${rule.minVolume},${rule.minDiff},${rule.ignoreZero}` : '-'}|${share ?? '-'}`
  const kept = memo.get(bar)
  if (kept?.key === key) return kept.footprint
  const rows = footprintRows(levels, tick, group)
  let maxVolume = 0
  let maxDelta = 0
  let maxTrades = 0
  let maxSide = 0
  for (let index = 0; index < rows.price.length; index++) {
    maxVolume = Math.max(maxVolume, rows.volume[index])
    maxDelta = Math.max(maxDelta, Math.abs(rows.buy[index] - rows.sell[index]))
    maxTrades = Math.max(maxTrades, rows.trades[index])
    maxSide = Math.max(maxSide, rows.buy[index], rows.sell[index])
  }
  const footprint: BarFootprint = {
    rows,
    imbalance: rule ? imbalances(rows, tick, group, rule) : new Uint8Array(rows.price.length),
    poc: pocRows(rows),
    valueArea: share === null ? null : valueArea(rows, share),
    maxVolume,
    maxDelta,
    maxTrades,
    maxSide,
  }
  memo.set(bar, { key, footprint })
  return footprint
}
