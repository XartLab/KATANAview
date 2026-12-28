// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'
import { VWAP_TWAP } from '../studies/vwap-twap'
import { emptyOutput, type Plot } from '../studies/types'
import type { Frame } from './frame'
import { drawStudy } from './study-plots'

// 线的断开（Plot.breaks，K16）：按周期清零的线（VWAP 每天重算）在周期之间不连，多日分时里每天一条自己的均价线。
// 记录型画布：只记 moveTo / lineTo，看一条线被分成了几段。

function recorder() {
  const calls: { op: string; args: number[] }[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key]
      return (...args: number[]) => calls.push({ op: key, args })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const DAY = 86_400_000
const bar = (time: number, close: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 10 })

function frame(bars: Bar[]): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    timeScale: { barSpacing: 10, rightOffset: 0, minBarSpacing: 0.5, maxBarSpacing: 400 },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(bars.length * 10)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(90)
  price.setPriceRange(0, 100)
  return {
    bars,
    time,
    price,
    options,
    precision: 2,
    now: 0,
    layout: {
      width: 400,
      height: 118,
      paneWidth: bars.length * 10,
      paneHeight: 90,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const line = (values: number[], breaks?: number[]): Plot => ({
  key: 'l',
  title: 'l',
  kind: 'line',
  values,
  color: '#fff',
  breaks,
})
const moves = (calls: { op: string }[]) => calls.filter((call) => call.op === 'moveTo').length

describe('线的断开', () => {
  const bars = [0, 1, 2, 3, 4, 5].map((index) => bar(index * 60_000, 10 + index))

  it('没有 breaks 时一笔连到底；有 breaks 时从那一根另起一段', () => {
    const plain = recorder()
    drawStudy(plain.ctx, frame(bars), { ...emptyOutput(), plots: [line([1, 2, 3, 4, 5, 6])] })
    expect(moves(plain.calls)).toBe(1)
    const broken = recorder()
    drawStudy(broken.ctx, frame(bars), { ...emptyOutput(), plots: [line([1, 2, 3, 4, 5, 6], [3])] })
    expect(moves(broken.calls)).toBe(2)
  })

  it('按颜色分段画的线（colors）同样断开', () => {
    const { ctx, calls } = recorder()
    const plot = { ...line([1, 2, 3, 4, 5, 6], [2, 4]), colors: ['#f00', '#f00', '#0f0', '#0f0', '#00f', '#00f'] }
    drawStudy(ctx, frame(bars), { ...emptyOutput(), plots: [plot] })
    // 每段画成独立的小线段：断开处（2、4）不该有从前一根连过来的线段，6 根 2 处断开剩 3 段。
    const segments = calls.filter((call) => call.op === 'moveTo').length
    expect(segments).toBe(3)
  })
})

describe('VWAP 每天另起一段', () => {
  it('跨日的 1 分钟柱：均价线在每天第一根断开，带子同样断开', () => {
    const day1 = [0, 1, 2].map((minute) => bar(DAY + 90 * 60_000 + minute * 60_000, 10 + minute))
    const day2 = [0, 1, 2].map((minute) => bar(2 * DAY + 90 * 60_000 + minute * 60_000, 20 + minute))
    const output = VWAP_TWAP.compute(
      [...day1, ...day2],
      { source: 'hlc3', anchor: 'day', band1: 1, band2: 0 },
      {
        tick: 0.01,
        visible: null,
      },
    )
    for (const plot of output.plots) expect(plot.breaks).toEqual([3])
    // 第二天第一根重新算：就是那一根自己的价。
    expect(output.plots[0].values[3]).toBeCloseTo(20, 6)
  })
})
