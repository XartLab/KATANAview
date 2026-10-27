// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Pt } from '../shared'
import { scenePitchfan } from '../scene/fib'
import { scenePitchfork } from '../scene/gann'
import type { SceneItem } from '../scene/types'
import type { DrawingStyle } from '../types'
import { OVERLAY_SPECS, PITCHFAN_LEVEL_DEFAULTS, PITCHFORK_LEVEL_DEFAULTS } from '../specs'
import { pitchforkExtendRight, pitchforkGeom } from './pitchfork'

// 叉子线家族的几何（#682）：三点 P0、P1、P2，四种叉子线的中线起点各不相同，层级线平行于中线、从 mid(P1,P2) ± 系数·(P2−P1)/2 起。
// 点取在整数上、P1 与 P2 同一列，期望值手算。
const P0: Pt = { x: 100, y: 300 }
const P1: Pt = { x: 300, y: 100 }
const P2: Pt = { x: 300, y: 200 }
const PTS = [P0, P1, P2]
const MID = { x: 300, y: 150 }

describe('叉子线的中线起点与方向', () => {
  it('安德鲁斯（Original）：从 P0 起，指向 mid(P1,P2)', () => {
    const g = pitchforkGeom('pitchfork', PTS)!
    expect(g.pivot).toEqual(P0)
    expect(g.dir).toEqual({ x: 200, y: -150 })
    expect(g.mid).toEqual(MID)
    expect(g.half).toEqual({ x: 0, y: 50 })
  })

  it('Schiff：起点在 P0 那根柱上，价格取 P0 与 P1 的一半', () => {
    const g = pitchforkGeom('schiff-pitchfork', PTS)!
    expect(g.pivot).toEqual({ x: 100, y: 200 })
    expect(g.dir).toEqual({ x: 200, y: -50 })
  })

  it('修正 Schiff：起点是 P0 与 P1 的中点（时间、价格都取一半）', () => {
    const g = pitchforkGeom('modified-schiff-pitchfork', PTS)!
    expect(g.pivot).toEqual({ x: 200, y: 200 })
    expect(g.dir).toEqual({ x: 100, y: -50 })
  })

  it('内部叉子线：起点是 mid(P1,P2)，方向是 P2 − mid(P0,P1)', () => {
    const g = pitchforkGeom('inside-pitchfork', PTS)!
    expect(g.pivot).toEqual(MID)
    expect(g.dir).toEqual({ x: 100, y: 0 })
  })

  it('四种的中线起点两两不同', () => {
    const kinds = ['pitchfork', 'schiff-pitchfork', 'modified-schiff-pitchfork', 'inside-pitchfork']
    const starts = new Set(kinds.map((kind) => JSON.stringify(pitchforkGeom(kind, PTS)!.pivot)))
    expect(starts.size).toBe(4)
  })

  it('三点退化（中线没有方向）时不画', () => {
    expect(pitchforkGeom('pitchfork', [P0, P0, P0])).toBeNull()
  })
})

describe('射向右缘', () => {
  it('沿方向延到绘图区右缘', () => {
    expect(pitchforkExtendRight({ x: 100, y: 300 }, { x: 200, y: -150 }, 500)).toEqual({ x: 500, y: 0 })
  })

  it('方向不往右时停在起点', () => {
    expect(pitchforkExtendRight({ x: 100, y: 300 }, { x: -1, y: 0 }, 500)).toEqual({ x: 100, y: 300 })
  })
})

type Line = Extract<SceneItem, { t: 'line' }>
const lines = (scene: SceneItem[]) => scene.filter((item): item is Line => item.t === 'line')
const W = 500

describe('叉子线的画面', () => {
  const style = OVERLAY_SPECS.pitchfork.defaults as DrawingStyle

  it('画柄 P1→P2、中线（画图颜色）、两侧各一条可见层级线（0.5 与 1）', () => {
    const scene = lines(scenePitchfork('pitchfork', PTS, false, W, style))
    expect(scene[0]).toMatchObject({ a: P1, b: P2, stroke: style.color })
    expect(scene[1]).toMatchObject({ a: P0, b: { x: 500, y: 0 }, stroke: style.color })
    const visible = PITCHFORK_LEVEL_DEFAULTS.filter((level) => level.visible)
    expect(scene).toHaveLength(2 + visible.length * 2)
    // 系数 1 的两条叉齿从 P1、P2 起，平行于中线。
    const tines = scene.filter((line) => line.stroke === '#2962ff')
    expect(tines.map((line) => line.a)).toEqual(expect.arrayContaining([P1, P2]))
    for (const tine of tines) {
      const dx = tine.b.x - tine.a.x
      const dy = tine.b.y - tine.a.y
      expect(dy / dx).toBeCloseTo(-150 / 200)
    }
  })

  it.each([
    ['pitchfork', P0],
    ['schiff-pitchfork', { x: 100, y: 200 }],
    ['modified-schiff-pitchfork', { x: 200, y: 200 }],
    ['inside-pitchfork', MID],
  ])('%s 的中线从它自己的起点画起', (kind, start) => {
    const median = lines(scenePitchfork(kind, PTS, false, W, style))[1]
    expect(median.a).toEqual(start)
    expect(median.b.x).toBe(W)
  })

  it('默认铺背景：每侧每段层级之间一块填充', () => {
    const fills = scenePitchfork('pitchfork', PTS, false, W, style).filter((item) => item.t === 'polygon')
    expect(fills).toHaveLength(2 * PITCHFORK_LEVEL_DEFAULTS.filter((level) => level.visible).length)
  })
})

describe('叉子扇（Pitchfan）', () => {
  const style = OVERLAY_SPECS.pitchfan.defaults as DrawingStyle

  it('从 P0 射出：中线指向 mid(P1,P2)，系数 1 的两条射线指向 P1、P2', () => {
    const scene = lines(scenePitchfan(PTS, false, W, style))
    const toward = (line: Line, target: Pt) =>
      Math.abs((line.b.y - P0.y) * (target.x - P0.x) - (line.b.x - P0.x) * (target.y - P0.y)) < 1e-6
    expect(scene[0]).toMatchObject({ a: P1, b: P2 })
    const rays = scene.slice(1)
    for (const ray of rays) expect(ray.a).toEqual(P0)
    expect(rays.some((ray) => ray.stroke === style.color && toward(ray, MID))).toBe(true)
    expect(rays.some((ray) => ray.stroke === '#2962ff' && toward(ray, P1))).toBe(true)
    expect(rays.some((ray) => ray.stroke === '#2962ff' && toward(ray, P2))).toBe(true)
    expect(rays).toHaveLength(1 + PITCHFAN_LEVEL_DEFAULTS.filter((level) => level.visible).length * 2)
  })
})
