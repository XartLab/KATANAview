// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { dynamicLevelsChannel } from './dynamic-levels-channel'
import { pocIndex, profileRows, valueArea } from './profile'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：levels 是 [价位, 主动买, 主动卖]，笔数记 1。 */
function bar(time: number, levels: readonly (readonly [number, number, number])[]): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell], index) =>
    rows.set([price, buy + sell, 1, buy, sell], index * PRICE_VOLUME.stride),
  )
  const prices = levels.map(([price]) => price)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    volume: 0,
    priceVolumes: rows,
  }
}

// 手算用的四根柱（最小价位 1，周期 2）。第 3 根（下标 3）自己的 110 价位很大，用来证明窗口不含当前这根。
const bars = [
  bar(0, [
    [100, 3, 2],
    [101, 10, 5],
    [102, 4, 6],
  ]),
  bar(1, [
    [101, 5, 5],
    [102, 10, 10],
    [103, 5, 5],
  ]),
  bar(2, [[104, 2, 1]]),
  bar(3, [[110, 500, 500]]),
]

const run = (given: StudyInputs = {}, tick = 1) => {
  const def = studyDef('dynamic-levels-channel')!
  const out = dynamicLevelsChannel(bars, resolveInputs(def, { period: 2, ...given }), { tick, visible: null })
  const get = (key: string) => out.plots.find((plot) => plot.key === key)!.values
  return { out, vah: get('vah'), val: get('val'), poc: get('poc') }
}

describe('动态价位通道（照 ATAS DynamicLevelsChannel）', () => {
  it('注册在注册表里，默认 40 根、成交量模式', () => {
    const def = studyDef('dynamic-levels-channel')
    expect(def?.overlay).toBe(true)
    expect(resolveInputs(def!)).toMatchObject({ period: 40, mode: 'volume' })
  })

  it('成交量：下标 2 用前两根。行 100/101/102/103 = 5/25/30/10，总 70、要 49；POC 102，下 3 行（101、100）30 > 上 1 行 10，低到 100，合计 60 ≥ 49', () => {
    const { poc, val, vah } = run()
    expect(poc.slice(0, 3)).toEqual([null, null, 102])
    expect([val[2], vah[2]]).toEqual([100, 102])
  })

  it('窗口往右滚、不含当前这根：下标 3 用第 1、2 根。行 101…104 = 10/20/10/3，POC 102，上 13 ≥ 下 10 → 高到 104；110 的大单不进来', () => {
    const { poc, val, vah } = run()
    expect([poc[3], val[3], vah[3]]).toEqual([102, 102, 104])
  })

  it('正 Delta：取 Delta 最大且为正的行。下标 2 是 101（Δ5），上 102、103 共 40 > 下 5 → 高到 103；下标 3 是 104（Δ1），下 40 → 低到 101', () => {
    const { poc, val, vah } = run({ mode: 'posDelta' })
    expect([poc[2], val[2], vah[2]]).toEqual([101, 101, 103])
    expect([poc[3], val[3], vah[3]]).toEqual([104, 101, 104])
  })

  it('负 Delta：下标 2 只有 102 是负的（Δ−2），价值区同成交量；下标 3 没有负的行，三条线都空', () => {
    const { poc, val, vah } = run({ mode: 'negDelta' })
    expect([poc[2], val[2], vah[2]]).toEqual([102, 100, 102])
    expect([poc[3], val[3], vah[3]]).toEqual([null, null, null])
  })

  it('Delta（绝对值）：下标 2 最大是 101（|5|）；下标 3 最大是 104（|1|）', () => {
    const { poc } = run({ mode: 'delta' })
    expect([poc[2], poc[3]]).toEqual([101, 104])
  })

  it('周期大于柱数、或不知道最小价位时没有输出；VAH 与 VAL 之间填色', () => {
    expect(run({ period: 4 }).poc).toEqual([null, null, null, null])
    expect(run({}, 0).vah).toEqual([null, null, null, null])
    const { out } = run()
    expect(out.bands).toEqual([expect.objectContaining({ upper: 'vah', lower: 'val' })])
  })

  it('窗口里的柱没有价位明细时不出值，不编数', () => {
    const plain: Bar[] = [0, 1, 2].map((time) => ({ time, open: 1, high: 2, low: 1, close: 2, volume: 5 }))
    const out = dynamicLevelsChannel(plain, resolveInputs(studyDef('dynamic-levels-channel')!, { period: 1 }), {
      tick: 1,
      visible: null,
    })
    expect(out.plots.every((plot) => plot.values.every((value) => value === null))).toBe(true)
  })

  it('滚动聚合跟朴素算法（每根重新用 profileRows 并窗口）在随机柱上逐根一样，四种计算方式、几种周期', () => {
    let seed = 7
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
    const tick = 0.5
    const noisy = Array.from({ length: 60 }, (_, time) => {
      // 价位有空隙、有零量的格子、有的柱完全没有价位明细。
      if (random() < 0.1) return { time, open: 1, high: 2, low: 1, close: 2, volume: 5 } as Bar
      const start = 100 + Math.floor(random() * 12) * tick
      const levels: [number, number, number][] = []
      for (let k = 0; k < 1 + Math.floor(random() * 8); k++)
        if (random() < 0.8)
          levels.push([
            start + k * tick * (1 + Math.floor(random() * 2)),
            Math.floor(random() * 9),
            Math.floor(random() * 9),
          ])
      return levels.length > 0 ? bar(time, levels) : bar(time, [[start, 1, 1]])
    })
    const naive = (period: number, mode: string, index: number) => {
      if (index < period) return null
      const rows = profileRows(noisy, index - period, index - 1, tick, 1)
      const count = rows.price.length
      if (count === 0) return null
      const first = rows.price[0]
      const size = Math.round((rows.price[count - 1] - first) / tick) + 1
      const volume = new Float64Array(size)
      const delta = new Float64Array(size)
      for (let k = 0; k < count; k++) {
        const at = Math.round((rows.price[k] - first) / tick)
        volume[at] = rows.volume[k]
        delta[at] = rows.buy[k] - rows.sell[k]
      }
      let at = -1
      if (mode === 'volume') at = pocIndex(volume)
      else
        for (let k = 0; k < size; k++) {
          const d = delta[k]
          const ok = mode === 'posDelta' ? d > 0 : mode === 'negDelta' ? d < 0 : d !== 0
          const better = (a: number, b: number) =>
            mode === 'posDelta' ? a > b : mode === 'negDelta' ? a < b : Math.abs(a) > Math.abs(b)
          if (ok && (at < 0 || better(d, delta[at]))) at = k
        }
      const area = valueArea(volume, 0.7, 3, at)
      return area ? [first + at * tick, first + area.high * tick, first + area.low * tick] : null
    }
    for (const mode of ['volume', 'posDelta', 'negDelta', 'delta'])
      for (const period of [1, 3, 10, 80]) {
        const def = studyDef('dynamic-levels-channel')!
        const out = dynamicLevelsChannel(noisy, resolveInputs(def, { period, mode }), { tick, visible: null })
        const get = (key: string) => out.plots.find((plot) => plot.key === key)!.values
        noisy.forEach((_, index) => {
          const want = naive(period, mode, index)
          expect([get('poc')[index], get('vah')[index], get('val')[index]]).toEqual(want ?? [null, null, null])
        })
      }
  })
})
