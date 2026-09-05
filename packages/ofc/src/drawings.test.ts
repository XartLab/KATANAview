// drawings.test.ts —— @katana/ofc 绘图层无头冒烟（Phase 4.1）。
//
// 复用 engine.render.test.ts 的「记录型 Canvas2D 上下文」模式：用假 ctx 记录调用流水，
// 断言「画了什么/命中谁」而不是「长什么样」。纯几何部分（distanceToSegment/clipLineToRect）
// 直接做数值断言；渲染走假 ctx；命中测试用假 mappers。
//
// 坐标铁律：模型只存 time+price，这里的所有映射闭包都是显式构造的确定性映射。

import { describe, expect, it } from 'vitest'
import {
  clipLineToRect,
  distanceToPoint,
  distanceToSegment,
  hitTestDrawings,
  renderDrawingHandles,
  renderDrawingLayer,
  type DrawingMappers,
  type OfcDrawing,
} from './drawings'
import type { EngineTheme } from './types'

const THEME: EngineTheme = {
  up: '#26a69a',
  down: '#ef5350',
  text: '#9598a1',
  grid: '#2a2e39',
  bg: '#0b0e13',
  accent: '#e0b84c',
  fpBuy: '#26a69a',
  fpSell: '#ef5350',
  fpNeutral: '#666666',
  fpGrid: '#333333',
  poc: '#ffc107',
  nakedPoc: '#ff9800',
  zeroLine: '#444444',
  fpText: '#f2f2f2',
  paneBg: '#121212',
  paneBorder: '#333333',
  labelText: '#B8BEC8',
  cvdZero: '#555555',
  pocMarker: '#E4B33D',
  sigAbs: '#ef5350',
  sigImbBuy: '#26a69a',
  sigImbSell: '#ef5350',
  sigDivBear: '#f44336',
  sigDivBull: '#4caf50',
  sigExh: '#2196f3',
  sigUa: '#ffc107',
  sigHvn: '#7c4dff',
  crosshair: '',
  wickUp: '',
  wickDown: '',
  borderUp: '',
  borderDown: '',
}

/** 确定性映射：time→x 线性（每 60 秒一格），price→y 反比（高价在顶）。 */
const MAPPERS: DrawingMappers = {
  xForTime: (t) => (t - 1_700_000_000) / 60,
  yForPrice: (p) => 500 - p,
  priceFmt: (p) => p.toFixed(2),
}

const CLIP = { x: 0, y: 0, w: 900, h: 500 }

const DRAWINGS: OfcDrawing[] = [
  {
    id: 't1',
    type: 'trendline',
    anchors: [
      { time: 1_700_000_000, price: 100 },
      { time: 1_700_000_120, price: 110 },
    ],
    createdAt: 1,
  },
  {
    id: 'h1',
    type: 'horizontal',
    anchors: [{ time: 1_700_000_000, price: 90 }],
    label: '支撑',
    createdAt: 2,
  },
  {
    id: 'm1',
    type: 'marker',
    anchors: [{ time: 1_700_000_060, price: 105 }],
    label: 'x',
    createdAt: 3,
  },
]

type Call = { fn: string; args: unknown[] }

function makeRecorder() {
  const calls: Call[] = []
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args })
    }
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineJoin: '',
    lineCap: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    save: rec('save'),
    restore: rec('restore'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    clip: rec('clip'),
    rect: rec('rect'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  } as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

describe('纯几何', () => {
  it('distanceToPoint', () => {
    expect(distanceToPoint(0, 0, 3, 4)).toBe(5)
  })

  it('distanceToSegment：垂距', () => {
    // 点 (0,1) 到水平线段 [(0,0),(10,0)] 的垂距 = 1
    expect(distanceToSegment(0, 1, 0, 0, 10, 0)).toBeCloseTo(1, 9)
  })

  it('distanceToSegment：投影落在段外时取端点距', () => {
    expect(distanceToSegment(12, 0, 0, 0, 10, 0)).toBeCloseTo(2, 9)
  })

  it('distanceToSegment：退化段（两点重合）', () => {
    expect(distanceToSegment(3, 4, 1, 1, 1, 1)).toBeCloseTo(Math.hypot(2, 3), 9)
  })

  it('clipLineToRect：全在矩形内原样返回', () => {
    expect(clipLineToRect(10, 10, 20, 20, CLIP)).toEqual([10, 10, 20, 20])
  })

  it('clipLineToRect：穿过矩形被裁剪', () => {
    const clipped = clipLineToRect(-10, 250, 950, 250, CLIP)
    expect(clipped).not.toBeNull()
    expect(clipped![0]).toBeCloseTo(0, 9)
    expect(clipped![2]).toBeCloseTo(900, 9)
    expect(clipped![1]).toBeCloseTo(250, 9)
  })

  it('clipLineToRect：完全在外返回 null', () => {
    expect(clipLineToRect(100, -50, 200, -50, CLIP)).toBeNull()
  })
})

describe('renderDrawingLayer 冒烟', () => {
  it('clip 到绘图区 + 三种图形各自落笔', () => {
    const { ctx, calls } = makeRecorder()
    renderDrawingLayer(ctx, DRAWINGS, MAPPERS, THEME, {}, CLIP)

    const fns = calls.map((c) => c.fn)
    expect(fns).toContain('save')
    expect(fns).toContain('rect') // clip 矩形
    expect(fns).toContain('clip')
    expect(fns).toContain('restore')

    // 趋势线：moveTo+lineTo+stroke + 两个端点小圆点 fill
    const moves = calls.filter((c) => c.fn === 'moveTo')
    expect(moves.length).toBeGreaterThanOrEqual(2)
    const arcs = calls.filter((c) => c.fn === 'arc')
    expect(arcs.length).toBeGreaterThanOrEqual(2)

    // horizontal：标注文字（支撑）+ 价格标签
    const texts = calls.filter((c) => c.fn === 'fillText').map((c) => c.args[0])
    expect(texts.some((t) => String(t).includes('90.00'))).toBe(true)
    expect(texts.some((t) => t === '支撑')).toBe(true)
  })

  it('style.color / lineDash 生效（draft 预览用虚线）', () => {
    const { ctx, calls } = makeRecorder()
    renderDrawingLayer(
      ctx,
      [DRAWINGS[0]],
      MAPPERS,
      THEME,
      { color: '#ff0000', lineWidth: 3, lineDash: [4, 4] },
      CLIP,
    )
    const setDashes = calls.filter((c) => c.fn === 'setLineDash')
    expect(setDashes).toHaveLength(2) // 设虚线 + 还原
    expect(setDashes[0].args[0]).toEqual([4, 4])
    expect(setDashes[1].args[0]).toEqual([])
  })

  it('空列表直接返回（无 save/clip 副作用）', () => {
    const { ctx, calls } = makeRecorder()
    renderDrawingLayer(ctx, [], MAPPERS, THEME, {}, CLIP)
    expect(calls).toEqual([])
  })
})

describe('renderDrawingHandles', () => {
  it('每个锚点画一个小方块', () => {
    const { ctx, calls } = makeRecorder()
    renderDrawingHandles(ctx, DRAWINGS, MAPPERS, THEME)
    const fills = calls.filter((c) => c.fn === 'fillRect')
    // trendline 2 + horizontal 1 + marker 1 = 4 个手柄
    expect(fills).toHaveLength(4)
  })
})

describe('hitTestDrawings', () => {
  it('命中趋势线本体（anchorIndex = -1）', () => {
    // 只测趋势线：点 (0.5, 397.5) 在线段上（dist 0），距两端锚点 > 2，hitRadius=2 时锚点不抢命中
    const hit = hitTestDrawings([DRAWINGS[0]], 0.5, 397.5, MAPPERS, 2)
    expect(hit).not.toBeNull()
    expect(hit!.drawing.id).toBe('t1')
    expect(hit!.anchorIndex).toBe(-1)
  })

  it('命中趋势线起点手柄（anchorIndex = 0）', () => {
    const hit = hitTestDrawings(DRAWINGS, 0, 400, MAPPERS, 8)
    expect(hit).not.toBeNull()
    expect(hit!.drawing.id).toBe('t1')
    expect(hit!.anchorIndex).toBe(0)
  })

  it('命中 marker 锚点', () => {
    // marker: time 1700000060 → x=1, price 105 → y=395
    const hit = hitTestDrawings(DRAWINGS, 1, 395, MAPPERS, 8)
    expect(hit).not.toBeNull()
    expect(hit!.drawing.id).toBe('m1')
    expect(hit!.anchorIndex).toBe(0)
  })

  it('命中 horizontal（任意 x，y 在线上）', () => {
    // horizontal: price 90 → y = 410
    const hit = hitTestDrawings(DRAWINGS, 500, 410, MAPPERS, 8)
    expect(hit).not.toBeNull()
    expect(hit!.drawing.id).toBe('h1')
  })

  it('半径外无命中返回 null', () => {
    const hit = hitTestDrawings(DRAWINGS, 500, 100, MAPPERS, 8)
    expect(hit).toBeNull()
  })

  it('距离更近者优先（两个锚点间取近的）', () => {
    // 点 (0,400) 恰在 t1 起点；同时距 m1 (1,395) 更远——应命中 t1 起点
    const hit = hitTestDrawings(DRAWINGS, 0, 400, MAPPERS, 8)
    expect(hit!.drawing.id).toBe('t1')
    expect(hit!.anchorIndex).toBe(0)
  })
})
