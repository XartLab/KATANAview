// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { drawStatsChart, statsIndex, statsRange, type StatsChartPalette } from './stats-chart'

function recorder() {
  const strokes: string[] = []
  const fills: { fill: string; alpha: number }[] = []
  const arcs: { x: number; y: number; r: number }[] = []
  const rects: { x: number; fill: string }[] = []
  let clips = 0
  const points: [number, number][] = []
  const g = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineJoin: 'miter',
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    clip() {
      clips += 1
    },
    moveTo(x: number, y: number) {
      points.push([x, y])
    },
    lineTo(x: number, y: number) {
      points.push([x, y])
    },
    bezierCurveTo(_a: number, _b: number, _c: number, _d: number, x: number, y: number) {
      points.push([x, y])
    },
    arc(x: number, y: number, r: number) {
      arcs.push({ x, y, r })
    },
    fill() {
      fills.push({ fill: String(this.fillStyle), alpha: this.globalAlpha })
    },
    stroke() {
      strokes.push(String(this.strokeStyle))
    },
    fillRect(x: number) {
      rects.push({ x, fill: String(this.fillStyle) })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, strokes, fills, arcs, rects, clips: () => clips, points }
}

const palette: StatsChartPalette = { up: '#0f0', down: '#f00', neutral: '#fff', guide: '#888', background: '#000' }

describe('统计面板的双线图', () => {
  it('纵轴：量从 0 起、顶上留一点；不从 0 起时上下各留范围的 8%', () => {
    expect(statsRange([1, 5], [2, 10], true)).toEqual([0, 10.8])
    const [low, high] = statsRange([100, 150], [120, 200], false)
    expect(low).toBeCloseTo(92)
    expect(high).toBeCloseTo(208)
    expect(statsRange([], [], true)).toEqual([0, 1])
  })

  it('指针落在最近的那一格', () => {
    // 宽 104、5 个点：点在 2、27、52、77、102。
    expect([0, 14, 16, 52, 88, 200].map((x) => statsIndex(x, 104, 5))).toEqual([0, 0, 1, 2, 3, 4])
  })

  it('两条线各描一次（买绿卖红），两线之间按上面那条线铺淡色，线下铺中性色；线不冲出纵向范围', () => {
    const { g, strokes, fills, clips, points } = recorder()
    drawStatsChart(g, [1, 4, 2], [3, 1, 2], { width: 104, height: 60, palette, hover: null, zero: true })
    expect(strokes).toEqual(['#0f0', '#f00'])
    expect(fills).toEqual([
      { fill: '#0f0', alpha: 0.12 },
      { fill: '#f00', alpha: 0.12 },
      { fill: '#fff', alpha: 0.04 },
    ])
    expect(clips()).toBe(3)
    for (const [, y] of points) expect(y).toBeGreaterThanOrEqual(0)
    for (const [, y] of points) expect(y).toBeLessThanOrEqual(56)
  })

  it('没有数的格（NaN）断开不画：不算进纵轴，也不画点', () => {
    expect(statsRange([NaN, 2], [4, NaN], true)).toEqual([0, 4.32])
    const { g, arcs, points } = recorder()
    drawStatsChart(g, [NaN, 4, 2], [3, NaN, 2], { width: 104, height: 60, palette, hover: 1, zero: true })
    for (const [x, y] of points) expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true)
    expect(arcs).toHaveLength(2)
  })

  it('指针下的那一格：一条竖线，两条线上各一个点（外圈是底色）', () => {
    const { g, arcs, rects } = recorder()
    drawStatsChart(g, [1, 4, 2], [3, 1, 2], { width: 104, height: 60, palette, hover: 1, zero: true })
    expect(rects).toEqual([{ x: 51.5, fill: '#888' }])
    // 纵轴 0–4.32，画在 8–56：4 在 56 - 4/4.32 × 48，1 在 56 - 1/4.32 × 48。
    expect(arcs.map((arc) => arc.x)).toEqual([52, 52, 52, 52])
    expect(arcs[1].y).toBeCloseTo(56 - (4 / 4.32) * 48)
    expect(arcs[3].y).toBeCloseTo(56 - (1 / 4.32) * 48)
    expect(arcs.map((arc) => arc.r)).toEqual([4.5, 3, 4.5, 3])
  })
})
