// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar } from '../model/types'
import { boldPrices, drawAxes } from './axes'
import type { Frame } from './frame'

// 时间轴的刻度字：伸出绘图区左右边的整个不写，不画被裁掉一半的字（K16）。记录型画布，量字宽按每个字 6px。

function recorder() {
  const texts: { text: string; x: number }[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
      if (key === 'fillText') return (text: string, x: number) => texts.push({ text, x })
      return () => undefined
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, texts }
}

const bars: Bar[] = Array.from({ length: 10 }, (_, index) => ({
  time: index * 60_000,
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume: 1,
}))

function frame(): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    timeScale: { barSpacing: 10, rightOffset: 0, minBarSpacing: 0.5, maxBarSpacing: 400 },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(100)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(90)
  return {
    bars,
    time,
    price,
    options,
    precision: 2,
    now: 0,
    layout: {
      width: 160,
      height: 118,
      paneWidth: 100,
      paneHeight: 90,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

describe('时间轴刻度字贴边', () => {
  it('第一根（x = 5）上 4 个字宽 24 的字伸出左边不写，正中的写，最后一根上的伸出右边不写', () => {
    const { ctx, texts } = recorder()
    drawAxes(
      ctx,
      frame(),
      [],
      [],
      [
        { index: 0, label: '12-01', alpha: 1 },
        { index: 5, label: '12-02', alpha: 1 },
        { index: 9, label: '12-03', alpha: 1 },
      ],
    )
    expect(texts.map((item) => item.text)).toEqual(['12-02'])
  })
})

describe('价格轴整数刻度加粗', () => {
  const ticks = (...prices: number[]) => prices.map((price) => ({ price, alpha: 1 }))

  it('步长 4000：只加粗 20000 的整数倍', () => {
    const shown = ticks(92000, 88000, 84000, 80000, 76000, 72000, 68000, 64000, 60000)
    expect([...boldPrices(shown)].sort((a, b) => a - b)).toEqual([60000, 80000])
  })

  it('小数步长也认；正在淡出的刻度不参与定步长', () => {
    expect([...boldPrices([...ticks(0.8, 0.9, 1, 1.1), { price: 0.95, alpha: 0.5 }])]).toEqual([1])
  })

  it('刻度不等距时不加粗', () => {
    expect([...boldPrices(ticks(100, 130, 200))]).toEqual([])
  })
})
