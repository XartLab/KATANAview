// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../../src/model/types'

// 确定性合成 K 线（固定种子的随机游走，1 分钟周期），只用来量画法与计算，不是行情。

export const STEP = 60_000
const START = Date.UTC(2020, 0, 1)

function mulberry32(seed: number) {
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
