// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { PriceScale } from '../model/price-scale'
import { scopeCoords } from '../primitives/drawing-coords'
import type { PrimitiveScope } from '../primitives/primitive'
import { lineShapeOf, linePrices } from './line-geometry'
import { sceneOf } from './scene'
import type { Drawing } from './types'

const MIN = 60_000
const T0 = Date.UTC(2026, 0, 5, 1, 0)
const at = (minute: number) => (T0 + minute * MIN) / 1000
const draw = (kind: Drawing['kind'], points: [minute: number, price: number][], style: object = {}) =>
  ({ id: 'd', kind, points: points.map(([m, price]) => ({ time: at(m), price })), style }) as unknown as Drawing
const times = (step: number, count: number) => Array.from({ length: count }, (_, i) => T0 + i * step * MIN)
const prices = (drawing: Drawing, on: number[], log = false) => linePrices(lineShapeOf(drawing)!, on, log)

describe('审查报的两处算错', () => {
  it('对数轴的水平通道：上沿是 110，不是 100.095', () => {
    const channel = draw('parallel-channel', [
      [0, 100],
      [5, 100],
      [0, 110],
    ])
    const { lower, upper } = prices(channel, times(1, 6), true)
    expect(lower[3]).toBeCloseTo(100, 9)
    expect(upper![3]).toBeCloseTo(110, 9)
  })

  it('M1 上画的线切到 M5：锚点落在包含它的那根，01:10 是 120，不是 126.67', () => {
    const line = draw(
      'trend-line',
      [
        [2, 100],
        [5, 110],
      ],
      { extendRight: true },
    )
    expect(prices(line, times(5, 3)).lower).toEqual([100, 110, 120])
  })
})

describe('跟图上画的同一条', () => {
  // 图的画法（sceneOf）给出像素线段，按根的中心取纵坐标换回价，逐根跟 linePrices 比。
  const onChart = (drawing: Drawing, on: number[], log: boolean) => {
    const bars = on.map((time): Bar => ({ time, open: 100, high: 101, low: 99, close: 100, volume: 1 }))
    const y = (price: number) => 900 - 300 * (log ? Math.log10(price) : price / 100)
    const priceAt = (py: number) => (log ? 10 ** ((900 - py) / 300) : ((900 - py) / 300) * 100)
    const scope = {
      bars,
      options: { priceScale: { mode: log ? 'log' : 'normal' } },
      y,
      x: (logical: number) => logical * 10,
      priceAt,
      logicalAt: (x: number) => x / 10,
      visible: { from: 0, to: bars.length },
      precision: 2,
      width: 800,
    } as unknown as PrimitiveScope
    const coords = scopeCoords(scope, 'UTC')
    const pts = drawing.points.map(({ time, price }) => ({ x: coords.timeToX(time)!, y: coords.priceToY(price)! }))
    const scene = sceneOf(drawing, pts, { w: 800, h: 900, coords: null, selected: false })
    const lines = scene.flatMap((item) => (item.t === 'line' ? [[item.a, item.b] as const] : []))
    return on.map((_time, i) => {
      const x = i * 10
      const found = lines.flatMap(([a, b]) => {
        const [l, r] = a.x <= b.x ? [a, b] : [b, a]
        if (l.x === r.x || x < l.x - 1e-6 || x > r.x + 1e-6) return []
        return [priceAt(l.y + ((r.y - l.y) * (x - l.x)) / (r.x - l.x))]
      })
      return found.length === 0 ? null : { low: Math.min(...found), high: Math.max(...found) }
    })
  }

  const cases: [string, Drawing][] = [
    [
      '趋势线',
      draw('trend-line', [
        [2, 100],
        [17, 130],
      ]),
    ],
    [
      '第二点画在左边、往右延长',
      draw(
        'trend-line',
        [
          [17, 130],
          [2, 100],
        ],
        { extendLeft: true },
      ),
    ],
    [
      '射线',
      draw('ray', [
        [6, 100],
        [12, 95],
      ]),
    ],
    [
      '两头延长',
      draw('extended-line', [
        [6, 100],
        [12, 112],
      ]),
    ],
    [
      '信息线',
      draw(
        'info-line',
        [
          [3, 100],
          [21, 90],
        ],
        { extendRight: true },
      ),
    ],
    [
      '平行通道',
      draw(
        'parallel-channel',
        [
          [4, 100],
          [20, 120],
          [8, 140],
        ],
        { extendRight: true },
      ),
    ],
    [
      '锚点在数据右边',
      draw('trend-line', [
        [10, 100],
        [70, 130],
      ]),
    ],
    [
      '锚点在数据左边',
      draw('trend-line', [
        [-20, 100],
        [20, 130],
      ]),
    ],
  ]
  for (const [name, drawing] of cases)
    for (const log of [false, true])
      for (const step of [1, 5])
        it(`${name}：${log ? '对数' : '线性'}轴，M${step}`, () => {
          const on = times(step, step === 1 ? 40 : 10)
          const mine = prices(drawing, on, log)
          onChart(drawing, on, log).forEach((shown, i) => {
            if (shown === null) return expect(mine.lower[i]).toBeNull()
            expect(mine.lower[i]).toBeCloseTo(shown.low, 6)
            expect((mine.upper ?? mine.lower)[i]).toBeCloseTo(shown.high, 6)
          })
        })

  it('价格轴的对数换算也是这一份', () => {
    const scale = new PriceScale({
      mode: 'log',
      inverted: false,
      autoScale: true,
      marginTop: 0,
      marginBottom: 0,
    } as never)
    expect(scale.toT(1000)).toBeCloseTo(3, 12)
    expect(scale.fromT(3)).toBeCloseTo(1000, 9)
  })
})

it('两点落进同一根：没有价；走到头以后写明', () => {
  const line = draw('trend-line', [
    [1, 100],
    [3, 110],
  ])
  expect(prices(line, times(5, 3)).lower).toEqual([null, null, null])
  expect(prices(line, times(1, 4)).ended).toBe(false)
  expect(prices(line, times(1, 5)).ended).toBe(true)
  expect(
    lineShapeOf(
      draw('fib-retracement', [
        [1, 1],
        [2, 2],
      ]),
    ),
  ).toBeNull()
})
