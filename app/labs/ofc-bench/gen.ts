// Synthetic deterministic data generator for the OFC benchmark page.
// No network, no kd-feed — pure seeded PRNG so runs are comparable across page loads
// and across machines. Shapes match @katana/ofc's public data contracts exactly
// (FootprintBar / OrderBook / PrintInput) — see packages/ofc/src/types.ts.

import type { FootprintBar, FootprintLevel, OrderBook, PrintInput } from '@katana/ofc'

/** mulberry32 — small, fast, seedable PRNG. Deterministic for a given seed:
 *  same seed -> same byte-for-byte sequence, so two page loads with the same
 *  ?bars=/&levels=/&heatCols=/&heatRows= produce identical synthetic datasets. */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const DEFAULT_SEED = 0xc0ffee

export type BarGenOptions = {
  count: number
  levelsPerBar: number
  tick?: number
  startPrice?: number
  barIntervalSec?: number
  seed?: number
}

/** Generates `count` synthetic footprint bars with `levelsPerBar` price levels each,
 *  via a bounded random walk on close price. Deterministic for a given seed. */
export function generateBars(opts: BarGenOptions): FootprintBar[] {
  const { count, levelsPerBar, tick = 0.01, startPrice = 100, barIntervalSec = 60, seed = DEFAULT_SEED } = opts
  const rng = mulberry32(seed)
  const bars: FootprintBar[] = new Array(count)
  let price = startPrice
  let t = 1_700_000_000 // arbitrary fixed epoch so runs are time-independent
  for (let i = 0; i < count; i++) {
    const open = price
    const drift = (rng() - 0.5) * tick * 40
    const close = Math.max(tick, open + drift)
    const wick = Math.abs(drift) * (0.5 + rng())
    const high = Math.max(open, close) + wick * rng()
    const low = Math.min(open, close) - wick * rng()

    const levels: FootprintLevel[] = new Array(levelsPerBar)
    const mid = (high + low) / 2
    let totalVolume = 0
    let bidVolume = 0
    let askVolume = 0
    let pocPrice = mid
    let pocVolume = -1
    for (let l = 0; l < levelsPerBar; l++) {
      const lvPrice = Math.round((low + (l / Math.max(1, levelsPerBar - 1)) * (high - low)) / tick) * tick
      const bv = Math.round(rng() * 500)
      const av = Math.round(rng() * 500)
      levels[l] = { price: lvPrice, bidVolume: bv, askVolume: av }
      totalVolume += bv + av
      bidVolume += bv
      askVolume += av
      if (bv + av > pocVolume) {
        pocVolume = bv + av
        pocPrice = lvPrice
      }
    }

    bars[i] = {
      time: t,
      open,
      high,
      low,
      close,
      levels,
      totalVolume,
      delta: askVolume - bidVolume,
      bidVolume,
      askVolume,
      pocPrice,
      pocVolume: Math.max(0, pocVolume),
    }
    price = close
    t += barIntervalSec
  }
  return bars
}

/** Mutates `bar` in place (new close/high/low + re-rolled level volumes) — used to
 *  simulate a live-updating "currently forming" candle without reallocating the
 *  whole bars array on every tick (that's the realistic kd-feed usage pattern). */
export function mutateLastBar(bar: FootprintBar, rng: () => number, tick: number): void {
  const drift = (rng() - 0.5) * tick * 20
  bar.close = Math.max(tick, bar.close + drift)
  bar.high = Math.max(bar.high, bar.close)
  bar.low = Math.min(bar.low, bar.close)
  let totalVolume = 0
  let bidVolume = 0
  let askVolume = 0
  let pocPrice = bar.pocPrice
  let pocVolume = -1
  for (const lv of bar.levels) {
    lv.bidVolume = Math.round(lv.bidVolume * 0.9 + rng() * 50)
    lv.askVolume = Math.round(lv.askVolume * 0.9 + rng() * 50)
    totalVolume += lv.bidVolume + lv.askVolume
    bidVolume += lv.bidVolume
    askVolume += lv.askVolume
    if (lv.bidVolume + lv.askVolume > pocVolume) {
      pocVolume = lv.bidVolume + lv.askVolume
      pocPrice = lv.price
    }
  }
  bar.totalVolume = totalVolume
  bar.bidVolume = bidVolume
  bar.askVolume = askVolume
  bar.delta = askVolume - bidVolume
  bar.pocPrice = pocPrice
  bar.pocVolume = Math.max(0, pocVolume)
}

/** Generates one synthetic order-book snapshot: `depthLevels` total price levels
 *  split evenly bid/ask around `mid`. depthLevels maps directly to the `heatRows`
 *  query-string param — it is the row dimension of the heat matrix per column. */
export function generateOrderBook(depthLevels: number, mid: number, tick: number, rng: () => number): OrderBook {
  const perSide = Math.max(1, Math.floor(depthLevels / 2))
  const bids: [number, number][] = new Array(perSide)
  const asks: [number, number][] = new Array(perSide)
  for (let i = 0; i < perSide; i++) {
    bids[i] = [Math.round((mid - (i + 1) * tick) / tick) * tick, Math.round(rng() * 200) + 1]
    asks[i] = [Math.round((mid + (i + 1) * tick) / tick) * tick, Math.round(rng() * 200) + 1]
  }
  return { bids, asks }
}

/** Generates `count` synthetic prints; roughly 1-in-6 exceed 300 lots so the default
 *  bubbleMinSize (OFC_DEFAULT_OPTIONS.bubbleMinSize) actually gets exercised. */
export function generatePrints(count: number, price: number, tick: number, rng: () => number): PrintInput[] {
  const out: PrintInput[] = new Array(count)
  for (let i = 0; i < count; i++) {
    const big = rng() < 0.16
    out[i] = {
      price: Math.round((price + (rng() - 0.5) * tick * 6) / tick) * tick,
      size: big ? 300 + Math.round(rng() * 900) : Math.round(rng() * 250),
      side: rng() < 0.5 ? 'buy' : 'sell',
    }
  }
  return out
}
