// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  LABEL_HEIGHT,
  TPS_HEIGHT,
  drawMarketStats,
  marketLayout,
  valueRange,
  type MarketPalette,
} from './market-stats-draw'

function recorder() {
  const strokes: { color: string; blur: number; points: [number, number][] }[] = []
  let path: [number, number][] = []
  const arcs: { x: number; y: number }[] = []
  const guides: { x: number; y: number; h: number }[] = []
  const g = {
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    shadowBlur: 0,
    lineWidth: 1,
    lineJoin: 'miter',
    clearRect() {},
    beginPath() {
      path = []
    },
    fill() {},
    moveTo(x: number, y: number) {
      path.push([x, y])
    },
    lineTo(x: number, y: number) {
      path.push([x, y])
    },
    stroke() {
      strokes.push({ color: String(this.strokeStyle), blur: this.shadowBlur, points: path })
    },
    arc(x: number, y: number) {
      arcs.push({ x, y })
    },
    fillRect(x: number, y: number, _w: number, h: number) {
      guides.push({ x, y, h })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, strokes, arcs, guides }
}

const palette: MarketPalette = { up: '#0f0', down: '#f00', guide: '#888', background: '#000' }

describe('市场统计的小折线', () => {
  it('三段：TPS 定高，深度与成交流平分剩下的；中间各留一行标题', () => {
    expect(marketLayout(400)).toEqual({
      tps: { top: 0, height: TPS_HEIGHT },
      depth: { top: TPS_HEIGHT + LABEL_HEIGHT, height: 152 },
      flow: { top: TPS_HEIGHT + 2 * LABEL_HEIGHT + 152, height: 152 },
    })
  })

  it('纵向范围：量从 0 起；深度按两条线的高低留一点边；没有数时是 0–1', () => {
    expect(valueRange([[1, null, 5]], true)).toEqual([0, 5.4])
    const [low, high] = valueRange(
      [
        [100, 120],
        [80, null],
      ],
      false,
    )
    expect(low).toBeCloseTo(76.8)
    expect(high).toBeCloseTo(123.2)
    expect(valueRange([[null]], true)).toEqual([0, 1])
  })

  it('TPS 一条（带光晕），深度、成交流各两条（卖红买绿）；没有数的点断开不画，各条线都在自己那一段里', () => {
    const { g, strokes } = recorder()
    const series = {
      tps: [1, 2, null, 4],
      bid: [10, 11, 12, 13],
      ask: [14, 15, 16, 17],
      buy: [0, 5, 0, 1],
      sell: [2, 0, 3, null],
    }
    drawMarketStats(g, series, { width: 300, height: 400, palette, hover: null })
    expect(strokes.map((stroke) => [stroke.color, stroke.blur])).toEqual([
      ['#0f0', 6],
      ['#f00', 0],
      ['#0f0', 0],
      ['#f00', 0],
      ['#0f0', 0],
    ])
    // TPS 断在第三个点：两笔 moveTo 起头。
    expect(strokes[0].points).toHaveLength(3)
    const layout = marketLayout(400)
    const inside = (points: [number, number][], band: { top: number; height: number }) =>
      points.every(([, y]) => y >= band.top && y <= band.top + band.height)
    expect(inside(strokes[0].points, layout.tps)).toBe(true)
    expect(inside(strokes[1].points, layout.depth) && inside(strokes[2].points, layout.depth)).toBe(true)
    expect(inside(strokes[3].points, layout.flow) && inside(strokes[4].points, layout.flow)).toBe(true)
  })

  it('指着某一点：三段各一条竖线，每条有数的线上一个点（外圈是底色）', () => {
    const { g, arcs, guides } = recorder()
    const series = { tps: [1, 2, 3], bid: [10, 11, 12], ask: [14, 15, 16], buy: [1, 2, 3], sell: [3, null, 1] }
    drawMarketStats(g, series, { width: 300, height: 400, palette, hover: 1 })
    expect(guides.map((guide) => guide.x)).toEqual([149.5, 149.5, 149.5])
    // TPS 1 个、深度 2 个、成交流 1 个（卖那条这一点没有数），每个点两层。
    expect(arcs).toHaveLength(8)
    expect(new Set(arcs.map((arc) => arc.x))).toEqual(new Set([150]))
  })
})
