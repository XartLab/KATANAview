// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, PRICE_VOLUME, type Bar } from '../model/types'
import { resolveInputs, studyDef } from '../studies/registry'
import { periodProfiles } from '../studies/volume-profile'
import { isTransparent } from './canvas'
import type { Frame, PaneView } from './frame'
import { placeValueLabels, crosshairLabelBand } from './price-labels'

const DAY = 86_400_000

/** 一根柱：一档价位，主动买 volume。 */
function bar(time: number, price: number, volume: number): Bar {
  const rows = new Float64Array(PRICE_VOLUME.stride)
  rows.set([price, volume, 1, volume, 0])
  return { time, open: price, high: price, low: price, close: price, volume, priceVolumes: rows }
}

/** 量字宽按字号的 0.6 倍一个字的画布（只量字，不画）。 */
const ctx = {
  font: '11px sans-serif',
  measureText: (text: string) => ({ width: text.length * 6.6 }),
} as unknown as CanvasRenderingContext2D

function frame(bars: Bar[]): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, { timeScale: { barSpacing: 20, rightOffset: 0 } })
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
    precision: 1,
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

/** 时段（日）成交量分布开着动态 POC 与动态价值区，算出来交给价格轴摆标签；只看这一格（不是主图，没有现价标签）。 */
function labels(bars: Bar[]) {
  const output = periodProfiles(
    bars,
    resolveInputs(studyDef('volume-profile-tpo')!, {
      layout: 'ticks',
      rows: 1,
      developingPoc: true,
      developingVa: true,
    }),
    { tick: 1, visible: null },
  )
  const f = frame(bars)
  const pane: PaneView = {
    id: 'vp',
    top: 0,
    height: 200,
    price: f.price,
    format: (value) => value.toFixed(1),
    main: false,
    collapsed: false,
    studies: [{ id: 'vp', name: 'VP', output, visible: true }],
  }
  return placeValueLabels(ctx, f, pane).map((placed) => placed.label.lines[0])
}

describe('价格轴上指标线的值标签', () => {
  it('成交量分布的动态线：最后一根是新时段的第一根（那一段透明）时，价格轴不标这三条线（#1216）', () => {
    // 第一天一根 100，第二天第一根 101：动态 POC、VAH、VAL 在第二天第一根都是透明的，免得两天的分布连起来
    expect(labels([bar(DAY - 60_000, 100, 1), bar(DAY, 101, 2)])).toEqual([])
  })

  it('新时段过了第一根，线看得见了，三条线照常标', () => {
    expect(labels([bar(DAY - 60_000, 100, 1), bar(DAY, 101, 2), bar(DAY + 60_000, 101, 1)])).toEqual([
      '101.0',
      '101.0',
      '101.0',
    ])
  })
})

describe('isTransparent', () => {
  it('transparent、alpha 为 0 的 rgba、#rrggbb00、#rgb0 是透明；别的不是', () => {
    for (const color of ['transparent', 'rgba(0,0,0,0)', 'rgba(12, 34, 56, 0.0)', '#11223300', '#1230'])
      expect([color, isTransparent(color)]).toEqual([color, true])
    for (const color of ['#ff0000', '#f00', 'rgba(0,0,0,0.5)', 'rgb(0,0,0)', '#112233ff', 'hsl(0 0% 0% / 0)'])
      expect([color, isTransparent(color)]).toEqual([color, false])
  })
})

describe('十字线价格标签盖住的刻度段（#2661）', () => {
  it('比标签上下各多半个刻度字高：离标签不到半个字高的刻度也不画', () => {
    const band = crosshairLabelBand(100, 400)
    expect(band.top).toBeLessThan(100 - 9)
    expect(band.bottom).toBeGreaterThan(100 + 9)
    // 刻度字中线离标签中线 16px（-0.10% 对 0.00% 的距离）也落在里面。
    expect(band.top).toBeLessThanOrEqual(100 - 16)
  })

  it('贴着窗格上下边时不伸出窗格', () => {
    expect(crosshairLabelBand(0, 400).top).toBe(0)
    expect(crosshairLabelBand(400, 400).bottom).toBe(400)
  })
})
