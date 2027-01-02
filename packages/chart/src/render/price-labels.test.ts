// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, PRICE_VOLUME, type Bar } from '../model/types'
import { resolveInputs, studyDef } from '../studies/registry'
import { periodProfiles } from '../studies/volume-profile'
import { isTransparent } from './canvas'
import type { Frame, PaneView } from './frame'
import { placeLabels, placeValueLabels, paintValueLabels, crosshairLabelBand } from './price-labels'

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

describe('价格轴标签自动让位、最新价不挪、合并与细连线', () => {
  it('最新价（priority）严格固定在真实价位，周围六类标签上下让位且互不重叠、不倒挂', () => {
    // 模拟 2 行现价（高 32px）与周围 6 枚标签挤在 y=195..205 之间
    const items = [
      { y: 196, lines: ['96020.0'] }, // 止盈
      { y: 198, lines: ['96010.0'] }, // 提醒
      { y: 199, lines: ['96005.0'] }, // 卖一
      { y: 200, lines: ['96000.0', '00:45'], priority: true }, // 最新价（两行）
      { y: 201, lines: ['95995.0'] }, // 买一
      { y: 202, lines: ['95990.0'] }, // 持仓
      { y: 204, lines: ['95980.0'] }, // 止损
    ]
    const tops = placeLabels(items, 400, 2)
    // 最新价中线严格等于 200（高度 32 → top = 184），丝毫不挪
    expect(tops[3]).toBe(184)
    // 严格保持价格顺序：上面 3 枚全在最新价上方，下面 3 枚全在最新价下方
    for (let i = 0; i < 3; i++) expect(tops[i] + 18 + 2).toBeLessThanOrEqual(tops[3] + 1e-6)
    for (let i = 4; i < 7; i++) expect(tops[i]).toBeGreaterThanOrEqual(tops[3] + 32 + 2 - 1e-6)
    // 任意相邻两枚之间至少留 2px 呼吸间隙
    const bands = items
      .map((item, i) => ({ top: tops[i], bottom: tops[i] + item.lines.length * 14 + 4 }))
      .sort((a, b) => a.top - b.top)
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i].top - bands[i - 1].bottom).toBeGreaterThanOrEqual(2 - 1e-6)
    }
  })

  it('最新价贴近底部时仍不挪动，下方放不下的标签借用上方空位而不重叠', () => {
    const items = [
      { y: 184, lines: ['96000.0', '00:30'], priority: true }, // 高 32 → top = 168, bottom = 200
      { y: 192, lines: ['95990.0'] },
      { y: 196, lines: ['95980.0'] },
    ]
    const tops = placeLabels(items, 200, 2)
    expect(tops[0]).toBe(168)
    expect(tops[1] + 18).toBeLessThanOrEqual(tops[0])
    expect(tops[2] + 18).toBeLessThanOrEqual(tops[0])
    expect(Math.abs(tops[1] - tops[2])).toBeGreaterThanOrEqual(18)
  })

  it('同价同色同标题标签合并为 ×N，异色标签各自保留；屏外标签贴边保留且不乱画连线', () => {
    const f = frame([bar(DAY, 100, 1)])
    const pane: PaneView = {
      id: 'main',
      top: 0,
      height: 200,
      price: f.price,
      format: (value) => value.toFixed(1),
      main: true,
      collapsed: false,
      studies: [],
    }
    const fWithPrimitives: Frame = {
      ...f,
      primitives: [
        {
          axisLabels: () => [
            { price: 500, text: '500.0', background: '#ffc03a' }, // 屏外：贴顶保留，不推挪现价
            { price: 100, text: '100.0', background: '#26a69a' },
            { price: 100, text: '100.0', background: '#26a69a' },
            { price: 100, text: '100.0', background: '#ef5350' },
          ],
        },
      ],
    }
    const placed = placeValueLabels(ctx, fWithPrimitives, pane)
    const offPane = placed.find((item) => item.label.lines[0] === '500.0')
    expect(offPane).toBeDefined()
    expect(offPane!.top).toBe(0)
    const green = placed.filter((item) => item.label.background === '#26a69a' && item.label.lines[0] === '100.0')
    expect(green).toHaveLength(1)
    expect(green[0].label.title).toBe('×2')
    expect(
      placed.filter((item) => item.label.background === '#ef5350' && item.label.lines[0] === '100.0'),
    ).toHaveLength(1)
  })

  it('让位后的价格轴标签画细连线回真实价位，并向带标题标签回告绘图区命中框', () => {
    const calls: { op: string; args: unknown[] }[] = []
    const recordCtx = new Proxy({ font: '11px sans-serif' } as Record<string, unknown>, {
      get(target, key: string) {
        if (key in target) return target[key]
        if (key === 'measureText') return (text: string) => ({ width: text.length * 6 })
        return (...args: unknown[]) => calls.push({ op: key, args })
      },
    }) as unknown as CanvasRenderingContext2D

    const f = frame([bar(DAY, 100, 1)])
    const pane: PaneView = {
      id: 'main',
      top: 0,
      height: 200,
      price: f.price,
      format: (value) => value.toFixed(1),
      main: true,
      collapsed: false,
      studies: [],
    }
    let alertBox: { left: number; right: number; top: number; bottom: number } | null = null
    const fWithAlert: Frame = {
      ...f,
      primitives: [
        {
          axisLabels: () => [
            {
              price: 100.1,
              text: '100.1',
              title: '提醒 ↑',
              background: '#ffc03a',
              onPlaced: (box) => {
                alertBox = box
              },
            },
            { price: 99.9, text: '99.9', background: '#26a69a' },
          ],
        },
      ],
    }
    const placed = placeValueLabels(recordCtx, fWithAlert, pane)
    paintValueLabels(recordCtx, fWithAlert, placed, 'right')
    // 提醒标签被现价挤开，应画出细连线（stroke）与真价圆点（arc），并回告绘图区内的标题矩形
    expect(calls.some((call) => call.op === 'stroke')).toBe(true)
    expect(calls.some((call) => call.op === 'arc')).toBe(true)
    expect(alertBox).not.toBeNull()
    expect(alertBox!.right).toBe(f.layout.paneWidth)
    expect(alertBox!.left).toBeLessThan(f.layout.paneWidth)
  })
})
