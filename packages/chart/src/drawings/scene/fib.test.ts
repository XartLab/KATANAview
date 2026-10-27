// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { Coords } from '../coords'
import type { Pt } from '../shared'
import { OVERLAY_SPECS } from '../specs'
import type { DataPoint, Drawing, DrawingKind } from '../types'
import { fibTimeZoneLevels } from '../kinds/fib-time'
import { spiralSamples } from '../kinds/hit-tests'
import { sceneOf } from './index'
import type { SceneItem } from './types'

// 斐波工具的几何（#683）：固定锚点上，各工具的层级线、圆、弧落在哪里。
// 坐标：第 i 根 K 线的时间是 i * 60 秒、x = i * 10；价格 p 在 y = 500 - p。窗格 800 × 400。

// 层级标签要量字宽：Node 里没有画布，给一个拿不到 2D 上下文的 document，量字退回按字数估（同 primitives/drawings.test.ts）。
beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) })
})
afterAll(() => {
  vi.unstubAllGlobals()
})

const W = 800
const H = 400
const coords = {
  timeToBarIndex: (t: number) => Math.round(t / 60),
  barIndexToTime: (i: number) => i * 60,
  timeToX: (t: number) => (t / 60) * 10,
  priceToY: (p: number) => 500 - p,
  yToPrice: (y: number) => 500 - y,
  pipSize: () => 0.01,
} as unknown as Coords

const at = (bar: number, price: number): DataPoint => ({ time: bar * 60, price }) as DataPoint
const screen = (p: DataPoint): Pt => ({ x: (p.time / 60) * 10, y: 500 - p.price })

function draw(kind: DrawingKind, points: DataPoint[]): { d: Drawing; items: SceneItem[] } {
  const d = {
    id: 'dw_1',
    kind,
    points,
    style: { ...OVERLAY_SPECS[kind].defaults },
    fmt: 2,
  } as unknown as Drawing
  return { d, items: sceneOf(d, points.map(screen), { w: W, h: H, coords, selected: false }) }
}

/** 竖直贯穿整个窗格的线：层级线的 x。 */
const verticals = (items: SceneItem[]) =>
  items
    .filter((it): it is Extract<SceneItem, { t: 'line' }> => it.t === 'line')
    .filter((it) => it.a.x === it.b.x && it.a.y === 0 && it.b.y === H)
    .map((it) => it.a.x)

const visibleCoeffs = (kind: DrawingKind) =>
  (OVERLAY_SPECS[kind].defaults?.levels ?? [])
    .filter((l) => l.visible)
    .map((l) => l.coeff)
    .sort((a, b) => a - b)

describe('斐波那契时间周期', () => {
  it('竖线落在第 0、1、2、3、5、8 … 89 个 p0→p1 柱距上', () => {
    // p0 在第 10 根、p1 在第 11 根：柱距 1，竖线在第 10 + 斐波那契数列根。
    const { items } = draw('fib-time-zone', [at(10, 100), at(11, 120)])
    const bars = verticals(items).map((x) => x / 10 - 10)
    expect(bars).toEqual([0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89])
  })

  it('柱距 3 时每档乘 3，按 K 线序号算', () => {
    const d = { points: [at(20, 100), at(23, 100)] } as unknown as Drawing
    const levels = fibTimeZoneLevels(d, [screen(at(20, 100)), screen(at(23, 100))], coords, [
      { coeff: 1, color: '#000', visible: true },
      { coeff: 5, color: '#000', visible: true },
      { coeff: 8, color: '#000', visible: true },
    ])
    expect(levels.map((l) => l.x / 10)).toEqual([23, 35, 44])
  })

  it('没有坐标时退回屏幕距离', () => {
    const d = { points: [at(0, 0), at(0, 0)] } as unknown as Drawing
    const levels = fibTimeZoneLevels(
      d,
      [
        { x: 100, y: 0 },
        { x: 130, y: 0 },
      ],
      null,
      [{ coeff: 2, color: '#000', visible: true }],
    )
    expect(levels[0].x).toBe(160)
  })
})

describe('趋势斐波那契时间', () => {
  it('竖线在 bar(p2) + 系数 × (bar(p1) − bar(p0))，取整到整根', () => {
    // p0 第 10 根、p1 第 14 根（柱距 4）、p2 第 20 根。
    const { items } = draw('trend-based-fib-time', [at(10, 100), at(14, 150), at(20, 120)])
    const expected = visibleCoeffs('trend-based-fib-time').map((c) => 20 + Math.round(c * 4))
    expect(verticals(items).map((x) => x / 10)).toEqual(expected)
    expect(expected).toEqual([20, 22, 22, 24, 26, 26, 28, 30, 30, 32])
  })
})

describe('斐波那契通道', () => {
  it('每档一条与 p0p1 平行的线，偏移 = 系数 × (p2 − p0)', () => {
    // p0 (100, 400)、p1 (300, 400) 是基线，p2 在 p0 正上方 100px。
    const { items } = draw('fib-channel', [at(10, 100), at(30, 100), at(10, 200)])
    const lines = items
      .filter((it): it is Extract<SceneItem, { t: 'line' }> => it.t === 'line')
      .filter((it) => it.a.y === it.b.y)
    const coeffs = visibleCoeffs('fib-channel')
    expect(lines.map((it) => it.a.y)).toEqual(coeffs.map((c) => 400 - 100 * c))
    for (const line of lines) expect([line.a.x, line.b.x]).toEqual([100, 300])
  })
})

describe('斐波那契圆', () => {
  it('以 p0p1 中点为心，半轴 = 系数 × |p1 − p0| / 2', () => {
    // p0 (100, 400)、p1 (300, 300)：中心 (200, 350)，半宽 100、半高 50。
    const { items } = draw('fib-circles', [at(10, 100), at(30, 200)])
    const rings = items.filter((it): it is Extract<SceneItem, { t: 'ellipse' }> => it.t === 'ellipse')
    const coeffs = visibleCoeffs('fib-circles')
    expect(coeffs).toHaveLength(11)
    expect(rings.map((it) => [it.cx, it.cy])).toEqual(coeffs.map(() => [200, 350]))
    expect(rings.map((it) => it.rx)).toEqual(coeffs.map((c) => 100 * c))
    expect(rings.map((it) => it.ry)).toEqual(coeffs.map((c) => 50 * c))
  })
})

describe('斐波那契螺旋', () => {
  it('从 p0 起，转满一圈正好过 p1，半径每四分之一圈长一个斐波那契数', () => {
    const p0 = { x: 200, y: 200 }
    const p1 = { x: 250, y: 200 }
    const samples = spiralSamples(p0, p1)
    expect(samples[0].x).toBeCloseTo(200)
    expect(samples[0].y).toBeCloseTo(200)
    // 每四分之一圈 50 个采样：第 200 个是一整圈，半径 5 × (|p0p1| / 5) = |p0p1|，方向回到 p0→p1。
    expect(samples[200].x).toBeCloseTo(250)
    expect(samples[200].y).toBeCloseTo(200)
    // 第 300 个是一圈半，半径 13 / 5 × 50 = 130，在 p0 的另一侧。
    expect(samples[300].x).toBeCloseTo(200 - 130)
    expect(samples[300].y).toBeCloseTo(200)
    // 默认顺时针（屏幕 y 向下）：四分之一圈后在 p0 下方；逆时针在上方。
    expect(samples[50].y).toBeGreaterThan(200)
    expect(spiralSamples(p0, p1, true)[50].y).toBeLessThan(200)
  })

  it('画出螺旋和 p0→p1 延长的连线', () => {
    const { items } = draw('fib-spiral', [at(20, 300), at(25, 300)])
    const spiral = items.find((it): it is Extract<SceneItem, { t: 'polyline' }> => it.t === 'polyline')
    expect(spiral?.pts).toEqual(spiralSamples({ x: 200, y: 200 }, { x: 250, y: 200 }))
  })
})

describe('斐波那契速度阻力弧', () => {
  it('以 p0 为心、半径 = 系数 × |p0p1| 的半圆，朝 p1 一侧鼓出', () => {
    // p0 (200, 200)、p1 (200, 300)：单位 100，p1 在下方，弧向下。
    const { items } = draw('fib-speed-resistance-arcs', [at(20, 300), at(20, 200)])
    const arcs = items
      .filter((it): it is Extract<SceneItem, { t: 'path' }> => it.t === 'path' && it.fill === 'none')
      .map((it) => it.d.match(/^M (\S+) (\S+) A (\S+) \S+ 0 0 (\d)/)!)
    const coeffs = visibleCoeffs('fib-speed-resistance-arcs')
    expect(coeffs).toHaveLength(11)
    expect(arcs.map((m) => Number(m[3]))).toEqual(coeffs.map((c) => 100 * c))
    expect(arcs.map((m) => Number(m[1]))).toEqual(coeffs.map((c) => 200 - 100 * c))
    // sweep 0：从左端逆时针（屏幕上）扫到右端，经过下方。
    expect(new Set(arcs.map((m) => m[4]))).toEqual(new Set(['0']))
  })
})

describe('斐波那契楔形', () => {
  it('以 p0 为顶点、两边之间的弧，半径 = 系数 × |p0p1|', () => {
    // p0 (100, 300)、p1 (300, 300) 水平向右，p2 在 p0 正上方：楔形是右上的四分之一圆。
    const { items } = draw('fib-wedge', [at(10, 200), at(30, 200), at(10, 400)])
    const arcs = items.filter(
      (it): it is Extract<SceneItem, { t: 'polyline' }> => it.t === 'polyline' && it.pts.length > 2,
    )
    const coeffs = visibleCoeffs('fib-wedge')
    expect(arcs).toHaveLength(coeffs.length)
    arcs.forEach((arc, i) => {
      const r = 200 * coeffs[i]
      const first = arc.pts[0]
      const last = arc.pts[arc.pts.length - 1]
      expect(first.x).toBeCloseTo(100 + r)
      expect(first.y).toBeCloseTo(300)
      expect(last.x).toBeCloseTo(100)
      expect(last.y).toBeCloseTo(300 - r)
      for (const p of arc.pts) expect(Math.hypot(p.x - 100, p.y - 300)).toBeCloseTo(r)
    })
  })
})
