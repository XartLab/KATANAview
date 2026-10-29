// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../../src/model/types'

// 确定性合成 K 线（固定种子的随机游走，1 分钟周期），只用来量画法与计算，不是行情。

export const STEP = 60_000
const START = Date.UTC(2020, 0, 1)

export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function makeBars(count: number, seed = 20261028): Bar[] {
  const rnd = mulberry32(seed)
  const gauss = () => {
    let s = 0
    for (let i = 0; i < 6; i++) s += rnd()
    return (s - 3) / Math.sqrt(0.5)
  }
  const bars: Bar[] = new Array(count)
  let price = 100
  for (let i = 0; i < count; i++) {
    const open = price
    const close = Math.max(1, open * (1 + 0.0004 * gauss()))
    const high = Math.max(open, close) * (1 + 0.0002 * rnd())
    const low = Math.min(open, close) * (1 - 0.0002 * rnd())
    bars[i] = { time: START + i * STEP, open, high, low, close, volume: Math.round(100 + rnd() * 900) }
    price = close
  }
  return bars
}

/** 实时更新序列：同一根（最后一根）的收盘价每次变一点，高低价跟着扩。 */
export function liveTicks(last: Bar, count: number, seed = 7): Bar[] {
  const rnd = mulberry32(seed)
  const out: Bar[] = []
  let close = last.close
  let high = last.high
  let low = last.low
  for (let i = 0; i < count; i++) {
    close = Math.max(1, close * (1 + 0.0003 * (rnd() - 0.5) * 2))
    high = Math.max(high, close)
    low = Math.min(low, close)
    out.push({ time: last.time, open: last.open, high, low, close, volume: last.volume + i })
  }
  return out
}

/** 订单流图型的最小价位。 */
export const TICK = 0.01
const TRADES_PER_BAR = 100
const STRIDE = PRICE_VOLUME.stride

/**
 * 带价位明细的 K 线（足迹、TPO 用）：每根按模拟逐笔生成（每根 100 笔，每笔价格随机游走约 1.2 个最小价位，带很弱的均值回归，
 * 免得 10 万根走到负价），笔按价位并成明细（价位升序、五列）。一根柱高低约十几个价位。固定种子，不是行情。
 */
export function makeOrderFlowBars(count: number, seed = 20261029): Bar[] {
  const rnd = mulberry32(seed)
  const gauss = () => {
    let s = 0
    for (let i = 0; i < 6; i++) s += rnd()
    return (s - 3) / Math.sqrt(0.5)
  }
  const prices = new Int32Array(TRADES_PER_BAR)
  const sizes = new Float64Array(TRADES_PER_BAR)
  const buys = new Uint8Array(TRADES_PER_BAR)
  const out: Bar[] = new Array(count)
  let price = 10_000
  for (let i = 0; i < count; i++) {
    let low = Infinity
    let high = -Infinity
    const open = price
    for (let k = 0; k < TRADES_PER_BAR; k++) {
      price = Math.max(1, Math.round(price + gauss() * 1.2 + 0.000005 * (10_000 - price)))
      prices[k] = price
      sizes[k] = 1 + Math.floor(rnd() * 20)
      buys[k] = rnd() < 0.5 ? 1 : 0
      if (price < low) low = price
      if (price > high) high = price
    }
    const width = high - low + 1
    const cells = new Float64Array(width * 4)
    let volume = 0
    let buyVolume = 0
    for (let k = 0; k < TRADES_PER_BAR; k++) {
      const at = (prices[k] - low) * 4
      cells[at] += sizes[k]
      cells[at + 1] += 1
      cells[at + 2] += buys[k] ? sizes[k] : 0
      cells[at + 3] += buys[k] ? 0 : sizes[k]
      volume += sizes[k]
      if (buys[k]) buyVolume += sizes[k]
    }
    let levels = 0
    for (let row = 0; row < width; row++) if (cells[row * 4 + 1] > 0) levels++
    const priceVolumes = new Float64Array(levels * STRIDE)
    let to = 0
    for (let row = 0; row < width; row++) {
      if (cells[row * 4 + 1] === 0) continue
      priceVolumes[to + PRICE_VOLUME.price] = (low + row) * TICK
      priceVolumes[to + PRICE_VOLUME.volume] = cells[row * 4]
      priceVolumes[to + PRICE_VOLUME.trades] = cells[row * 4 + 1]
      priceVolumes[to + PRICE_VOLUME.buyVolume] = cells[row * 4 + 2]
      priceVolumes[to + PRICE_VOLUME.sellVolume] = cells[row * 4 + 3]
      to += STRIDE
    }
    out[i] = {
      time: START + i * STEP,
      open: open * TICK,
      high: high * TICK,
      low: low * TICK,
      close: price * TICK,
      volume,
      buyVolume,
      priceVolumes,
    }
  }
  return out
}

/** 订单流的实时更新序列：最后一根每次多一笔成交（价位明细跟着变，高低收量跟着扩）。 */
export function liveOrderFlow(last: Bar, count: number, seed = 11): Bar[] {
  const rnd = mulberry32(seed)
  const levels = new Map<number, number[]>()
  const source = last.priceVolumes!
  for (let at = 0; at < source.length; at += STRIDE)
    levels.set(Math.round(source[at] / TICK), Array.from(source.subarray(at + 1, at + STRIDE)))
  let close = Math.round(last.close / TICK)
  let high = Math.round(last.high / TICK)
  let low = Math.round(last.low / TICK)
  let volume = last.volume
  let buyVolume = last.buyVolume ?? 0
  const out: Bar[] = []
  for (let i = 0; i < count; i++) {
    close = Math.max(1, close + Math.round((rnd() - 0.5) * 3))
    high = Math.max(high, close)
    low = Math.min(low, close)
    const size = 1 + Math.floor(rnd() * 20)
    const buy = rnd() < 0.5
    const row = levels.get(close) ?? [0, 0, 0, 0]
    row[0] += size
    row[1] += 1
    row[buy ? 2 : 3] += size
    levels.set(close, row)
    volume += size
    if (buy) buyVolume += size
    const keys = [...levels.keys()].sort((a, b) => a - b)
    const priceVolumes = new Float64Array(keys.length * STRIDE)
    keys.forEach((key, k) => {
      priceVolumes[k * STRIDE] = key * TICK
      priceVolumes.set(levels.get(key)!, k * STRIDE + 1)
    })
    out.push({
      time: last.time,
      open: last.open,
      high: high * TICK,
      low: low * TICK,
      close: close * TICK,
      volume,
      buyVolume,
      priceVolumes,
    })
  }
  return out
}
