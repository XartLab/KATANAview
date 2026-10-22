// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'
import type { MarkProfile } from '../studies/types'
import type { Frame } from './frame'
import { drawProfiles } from './study-profiles'

type Call = { op: string; args: number[]; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      return (...args: number[]) => calls.push({ op: key, args, fill: target.fillStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, rects: () => calls.filter((call) => call.op === 'fillRect') }
}

const bars: Bar[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => ({
  time: index * 60_000,
  open: 100,
  high: 104,
  low: 96,
  close: 101,
  volume: 1,
}))

function frame(): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, { timeScale: { barSpacing: 40, rightOffset: 0, maxBarSpacing: 400 } })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(90, 110, 100)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 228,
      paneWidth: 400,
      paneHeight: 200,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const profile = (patch: Partial<MarkProfile> = {}): MarkProfile => ({
  from: null,
  to: null,
  step: 1,
  tick: 1,
  placement: 'right',
  width: 0.3,
  rows: [
    { price: 100, values: [30, 10] },
    { price: 101, values: [5, 5] },
  ],
  colors: ['up', 'down'],
  areaColors: ['UP', 'DOWN'],
  poc: { price: 100, color: 'poc', width: 2, extend: false },
  valueArea: { low: 100, high: 100, color: null, extendHigh: false, extendLow: false },
  ...patch,
})

const extent = { from: 0, to: 9 }

describe('成交量分布的画法', () => {
  it('画在右边：最长的行占框宽 30%，买的一段贴着右边、卖的接着往左；价值区里的行用深的颜色', () => {
    const { ctx, rects } = recorder()
    const f = frame()
    drawProfiles(ctx, f, [{ profiles: [profile()] }], extent)
    const [buy, sell, other, otherSell] = rects()
    // 最长的行 40 → 400 × 30% = 120px：买 90、卖 30
    expect([buy.fill, buy.args[0], buy.args[2]]).toEqual(['UP', 310, 90])
    expect([sell.fill, sell.args[0], sell.args[2]]).toEqual(['DOWN', 280, 30])
    expect([other.fill, other.args[0], other.args[2], otherSell.fill]).toEqual(['up', 385, 15, 'down'])
    // 一行占 [价 − 半档, 价 + 一档 − 半档]，行高超过 4px 时下面留 1px 缝
    expect(buy.args[1]).toBe(Math.round(f.price.yOf(100.5)))
    expect(buy.args[3]).toBe(Math.round(f.price.yOf(99.5)) - Math.round(f.price.yOf(100.5)) - 1)
  })

  it('POC 线画在那一行的中线、横贯框；extend 的画到图的右边；价值区的线有颜色才画', () => {
    const { ctx, rects } = recorder()
    const f = frame()
    drawProfiles(
      ctx,
      f,
      [
        {
          profiles: [
            profile({
              from: 2,
              to: 4,
              placement: 'left',
              valueArea: { low: 100, high: 101, color: 'va', extendHigh: true, extendLow: false },
            }),
          ],
        },
      ],
      extent,
    )
    const lines = rects().filter((call) => ['va', 'poc'].includes(String(call.fill)))
    expect(lines.map((call) => call.fill)).toEqual(['va', 'va', 'poc'])
    const [high, low, poc] = lines
    // 框从第 2 根左沿（80）到第 4 根右沿（200）
    expect([high.args[0], high.args[0] + high.args[2]]).toEqual([80, 400])
    expect([low.args[0], low.args[0] + low.args[2]]).toEqual([80, 200])
    expect([poc.args[1], poc.args[3]]).toEqual([Math.round(f.price.yOf(100) - 1), 2])
    // 画在左边：从框的左沿往右
    const [buy] = rects()
    expect([buy.args[0], buy.args[2]]).toEqual([80, 27])
  })

  it('框跟看得见的那段没有交集的不画', () => {
    const { ctx, rects } = recorder()
    drawProfiles(ctx, frame(), [{ profiles: [profile({ from: 20, to: 30 })] }], extent)
    expect(rects()).toEqual([])
  })
})
