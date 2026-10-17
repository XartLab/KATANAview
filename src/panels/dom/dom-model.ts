// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { askBucket, bidBucket, groupSide } from '../kit/grouping'

// 市场深度（DOM）的模型：把盘口与逐笔按价位合并成一行一行，纯函数，画法只管把行画出来。
// 照 OpenMarket 的 Order Book DOM（2026-10-06 读自其用户指南与文档截图）：
// - 六列：Bids、Buys、Price、Sells、Asks、Delta；Delta = (Buys − Sells) / (Buys + Sells)。
// - Buys / Sells 是主动买卖的累计量，从小部件打开起一直累加。
// - 买单与卖单的条长、热力都按「相对最大深度」：这里取看得见的那些行里最大的一档。
// 价格一律换成「第几个最小变动价位」的整数来算，免得浮点数在合并时对不齐。

/** 单位：币（基础币）或美元（按价位折算）。 */
export type Units = 'base' | 'usd'

type Tally = { buy: number; sell: number; buyQuote: number; sellQuote: number }

/** 主动买卖的累计：按最小价位存，换合并档位不丢数；换品种时新建一个。 */
export class TradeTally {
  readonly byTick = new Map<number, Tally>()

  constructor(readonly tick: number) {}

  add(trades: readonly Trade[]): void {
    for (const trade of trades) {
      if (trade.side === 'unknown') continue
      const ticks = Math.round(trade.price / this.tick)
      let entry = this.byTick.get(ticks)
      if (!entry) this.byTick.set(ticks, (entry = { buy: 0, sell: 0, buyQuote: 0, sellQuote: 0 }))
      if (trade.side === 'buy') {
        entry.buy += trade.amount
        entry.buyQuote += trade.amount * trade.price
      } else {
        entry.sell += trade.amount
        entry.sellQuote += trade.amount * trade.price
      }
    }
  }

  /** 按档位合并：主动买往上归、主动卖往下归。 */
  grouped(step: number): Map<number, Tally> {
    const out = new Map<number, Tally>()
    const slot = (index: number) => {
      let entry = out.get(index)
      if (!entry) out.set(index, (entry = { buy: 0, sell: 0, buyQuote: 0, sellQuote: 0 }))
      return entry
    }
    for (const [ticks, entry] of this.byTick) {
      if (entry.buy > 0) {
        const target = slot(askBucket(ticks, step))
        target.buy += entry.buy
        target.buyQuote += entry.buyQuote
      }
      if (entry.sell > 0) {
        const target = slot(bidBucket(ticks, step))
        target.sell += entry.sell
        target.sellQuote += entry.sellQuote
      }
    }
    return out
  }
}

export type DomRow = {
  /** 档位序号；价格 = index × step × tick。 */
  index: number
  price: number
  bid: number | null
  ask: number | null
  buys: number | null
  sells: number | null
  /** (Buys − Sells) / (Buys + Sells)，-1 到 1；没有成交是 null。 */
  delta: number | null
  /** 买一所在的那一行。 */
  best: boolean
}

export type DomInput = {
  bids: ReadonlyMap<number, number>
  asks: ReadonlyMap<number, number>
  tally: TradeTally
  tick: number
  /** 合并档位（最小变动价位的倍数）。 */
  step: number
  units: Units
  /** 最上面一行的档位序号；往下一行减一。 */
  top: number
  count: number
}

/** 从最上面一行往下 count 行。盘口里没有的价位也出一行（各列为空），跟 OpenMarket 一样是连续的价梯。 */
export function domRows({ bids, asks, tally, tick, step, units, top, count }: DomInput): DomRow[] {
  const bidLevels = groupSide(bids, tick, step, 'bid')
  const askLevels = groupSide(asks, tick, step, 'ask')
  const trades = tally.grouped(step)
  const best = bestBidIndex(bidLevels)
  const rows: DomRow[] = []
  for (let offset = 0; offset < count; offset += 1) {
    const index = top - offset
    const price = index * step * tick
    const usd = units === 'usd'
    const bid = bidLevels.get(index)
    const ask = askLevels.get(index)
    const traded = trades.get(index)
    const buys = traded && traded.buy > 0 ? (usd ? traded.buyQuote : traded.buy) : null
    const sells = traded && traded.sell > 0 ? (usd ? traded.sellQuote : traded.sell) : null
    rows.push({
      index,
      price,
      bid: bid === undefined ? null : usd ? bid * price : bid,
      ask: ask === undefined ? null : usd ? ask * price : ask,
      buys,
      sells,
      delta: traded && traded.buy + traded.sell > 0 ? (traded.buy - traded.sell) / (traded.buy + traded.sell) : null,
      best: index === best,
    })
  }
  return rows
}

/** 买一所在的档位；没有买单是 null。 */
export function bestBidIndex(bidLevels: ReadonlyMap<number, number>): number | null {
  let best: number | null = null
  for (const index of bidLevels.keys()) if (best === null || index > best) best = index
  return best
}

/** 让买一落在第 middle 行时，最上面一行的档位。 */
export const topForCenter = (center: number, middle: number) => center + middle

/**
 * 热力强度 0–1：相对最大深度，再按灵敏度做一次幂。灵敏度 50 是线性；往上调，小单也亮（幂小于 1）；
 * 往下调，只有大墙亮（幂大于 1）。OpenMarket 只说滑块调「热力高亮的强度，让流动性墙更显眼」，没给公式。
 */
export function heat(value: number, max: number, sensitivity: number): number {
  if (max <= 0 || value <= 0) return 0
  const gamma = 2 ** ((50 - sensitivity) / 25)
  return Math.min(1, (value / max) ** gamma)
}

/** 数量的显示：小于 100 留两位小数，再大用 K / M。 */
export function formatAmount(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`
  if (value >= 1e4) return `${(value / 1e3).toFixed(1)}K`
  if (value >= 100) return value.toFixed(0)
  return value.toFixed(2)
}

export function formatDelta(delta: number): string {
  const percent = Math.round(delta * 100)
  return `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent)}%`
}
