// render/volume-overlay.test.ts —— Volume 叠加层（CERE-347）判据：
//  - Classic 三档亮度阈值（> MA×1.5 亮、> MA×2.5 最亮 + 1px 外框，等于阈值不升档）；
//  - Pressure 三色（收盘位置上/下 1/3、中间 neutral、十字星 neutral）；
//  - MA 值（尾随 SMA，起始不足周期取已有均值；周期钳到 2–200）；
//  - CLX 触发（量 > MA×2.5 且任一影线 ≥ 40% range）；
//  - 渲染：柱全部落在主图底部 20%，minFilter 过滤，MA 折线 / CLX 文字按开关出现；
//  - 引擎接线：showVolumeOverlay 打开后 draw() 在主图底部 20% 画柱（记录型 Canvas2D 替身）。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from '../engine'
import { withAlpha } from '../paint'
import type { EngineTheme, FootprintBar } from '../types'
import type { MainView } from './layers'
import {
  clampMaPeriod,
  drawVolumeOverlay,
  isClimax,
  pressureSide,
  volumeBarColor,
  volumeMa,
  volumeTier,
  VOLUME_MA_PERIOD_MAX,
  VOLUME_MA_PERIOD_MIN,
  VOLUME_OVERLAY_RATIO,
  VOLUME_TIER_ALPHA,
  type VolumeOverlayParams,
} from './volume-overlay'

type Call = { fn: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; font?: string; textAlign?: string }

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
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 0,
    globalAlpha: 1,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: rec('drawImage'),
    fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx.fillStyle }),
    strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, strokeStyle: ctx.strokeStyle }),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font, textAlign: ctx.textAlign }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle }),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const THEME = { up: '#26a69a', down: '#ef5350', text: '#9598a1', fpNeutral: '#666666' } as EngineTheme

function bar(time: number, o: number, h: number, l: number, c: number, totalVolume: number, delta = 0): FootprintBar {
  return {
    time,
    open: o,
    high: h,
    low: l,
    close: c,
    levels: [{ price: c, bidVolume: totalVolume / 2, askVolume: totalVolume / 2 }],
    totalVolume,
    delta,
    bidVolume: totalVolume / 2,
    askVolume: totalVolume / 2,
    pocPrice: c,
    pocVolume: totalVolume,
  }
}

describe('volumeMa / clampMaPeriod', () => {
  it('尾随 SMA：起始不足周期取已有样本均值', () => {
    expect(Array.from(volumeMa([10, 20, 30, 40, 50], 3))).toEqual([10, 15, 20, 30, 40])
  })

  it('周期钳到 2–200，取整；非法值落回默认 20', () => {
    expect(clampMaPeriod(1)).toBe(VOLUME_MA_PERIOD_MIN)
    expect(clampMaPeriod(500)).toBe(VOLUME_MA_PERIOD_MAX)
    expect(clampMaPeriod(20.4)).toBe(20)
    expect(clampMaPeriod(NaN)).toBe(20)
    // 周期 1 → 钳到 2：MA 不再等于自身
    expect(Array.from(volumeMa([10, 30], 1))).toEqual([10, 20])
  })

  it('非有限量按 0 计，不污染窗口', () => {
    expect(Array.from(volumeMa([10, NaN, 20], 2))).toEqual([10, 5, 10])
  })
})

describe('volumeTier（Classic 三档）', () => {
  it('> MA×1.5 → 1，> MA×2.5 → 2，恰好等于阈值不升档', () => {
    expect(volumeTier(150, 100)).toBe(0)
    expect(volumeTier(151, 100)).toBe(1)
    expect(volumeTier(250, 100)).toBe(1)
    expect(volumeTier(251, 100)).toBe(2)
  })

  it('MA 不为正时恒为普通档', () => {
    expect(volumeTier(1000, 0)).toBe(0)
    expect(volumeTier(1000, NaN)).toBe(0)
  })
})

describe('pressureSide（Pressure 三色）', () => {
  it('收盘在上 1/3 买压 / 下 1/3 卖压 / 中间 neutral', () => {
    expect(pressureSide({ high: 110, low: 100, close: 108 })).toBe('up')
    expect(pressureSide({ high: 110, low: 100, close: 102 })).toBe('down')
    expect(pressureSide({ high: 110, low: 100, close: 105 })).toBe('neutral')
  })

  it('阈值处：≥ 2/3 为 up、≤ 1/3 为 down；十字星 neutral', () => {
    expect(pressureSide({ high: 103, low: 100, close: 102 })).toBe('up')
    expect(pressureSide({ high: 103, low: 100, close: 101 })).toBe('down')
    expect(pressureSide({ high: 100, low: 100, close: 100 })).toBe('neutral')
  })
})

describe('isClimax（CLX）', () => {
  it('量 > MA×2.5 且任一影线 ≥ 40% range 才触发', () => {
    // 下影 5 / range 10 = 50% ✓，量 300 > 250 ✓
    expect(isClimax({ open: 105, high: 110, low: 100, close: 106, totalVolume: 300 }, 100)).toBe(true)
    // 光头光脚：无影线
    expect(isClimax({ open: 100, high: 110, low: 100, close: 110, totalVolume: 300 }, 100)).toBe(false)
    // 影线够但量只到高量档（200 < 250）
    expect(isClimax({ open: 105, high: 110, low: 100, close: 106, totalVolume: 200 }, 100)).toBe(false)
    // 上影 3 / 10 = 30% 不够
    expect(isClimax({ open: 101, high: 110, low: 100, close: 107, totalVolume: 300 }, 100)).toBe(false)
    // 恰好 40%
    expect(isClimax({ open: 100, high: 110, low: 100, close: 106, totalVolume: 300 }, 100)).toBe(true)
  })
})

describe('volumeBarColor', () => {
  it('classic 按蜡烛方向；pressure 按收盘位置；delta 按符号', () => {
    const up = bar(0, 100, 110, 100, 108, 10, -5)
    const dn = bar(0, 108, 110, 100, 102, 10, 5)
    expect(volumeBarColor(up, 'classic', THEME)).toBe(THEME.up)
    expect(volumeBarColor(dn, 'classic', THEME)).toBe(THEME.down)
    expect(volumeBarColor(up, 'pressure', THEME)).toBe(THEME.up)
    expect(volumeBarColor(dn, 'pressure', THEME)).toBe(THEME.down)
    expect(volumeBarColor(bar(0, 104, 110, 100, 105, 10), 'pressure', THEME)).toBe(THEME.fpNeutral)
    expect(volumeBarColor(up, 'delta', THEME)).toBe(THEME.down) // delta −5
    expect(volumeBarColor(dn, 'delta', THEME)).toBe(THEME.up) // delta +5
    expect(volumeBarColor(bar(0, 100, 110, 100, 108, 10, 0), 'delta', THEME)).toBe(THEME.fpNeutral)
  })
})

describe('drawVolumeOverlay（渲染）', () => {
  const PLOT_H = 500
  const PLOT_W = 800
  const BAR_W = 20
  /** 五根 bar：前四根量 100，最后一根 1000（MA(4)=325 → 1000 > 812.5 高潮档）且上影 9/10 → CLX */
  const vis: FootprintBar[] = [
    bar(0, 100, 110, 100, 109, 100, 5), // 收阳、收盘上 1/3、delta +
    bar(60, 109, 110, 100, 101, 100, -5), // 收阴、收盘下 1/3、delta −
    bar(120, 104, 110, 100, 105, 100, 0), // 收阳、收盘中间、delta 0
    bar(180, 100, 110, 100, 108, 100, 1),
    bar(240, 100, 110, 100, 101, 1000, 3),
  ]
  const ma = volumeMa(vis.map((b) => b.totalVolume), 4)
  const view: MainView = {
    t: THEME,
    vis,
    lo: 99,
    hi: 111,
    plotW: PLOT_W,
    plotH: PLOT_H,
    barW: BAR_W,
    tick: 1,
    rawCellH: 10,
    y: (p) => PLOT_H - ((p - 99) / 12) * PLOT_H,
    xAt: (i) => PLOT_W - (vis.length - i) * BAR_W,
  }
  const params = (over: Partial<VolumeOverlayParams> = {}): VolumeOverlayParams => ({
    ma,
    startIdx: 0,
    colorMode: 'classic',
    showMa: true,
    showClimax: true,
    minFilter: 0,
    hoverIdx: -1,
    ...over,
  })
  const rects = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect')

  it('柱全部落在主图底部 20% 内，最高柱贴满 20% 高度', () => {
    const { ctx, calls } = makeRecorder()
    drawVolumeOverlay(ctx, view, params())
    const rs = rects(calls)
    expect(rs).toHaveLength(vis.length)
    const bandTop = PLOT_H * (1 - VOLUME_OVERLAY_RATIO)
    for (const r of rs) {
      const [, y, , h] = r.args as number[]
      expect(y).toBeGreaterThanOrEqual(bandTop)
      expect(y + h).toBeCloseTo(PLOT_H, 6)
    }
    const [, yMax, , hMax] = rs[4].args as number[]
    expect(hMax).toBeCloseTo(PLOT_H * VOLUME_OVERLAY_RATIO - 2, 6)
    expect(yMax).toBeCloseTo(bandTop + 2, 6)
  })

  it('Classic：普通档 alpha 低、高潮档最亮 + 1px 外框；MA 折线与 CLX 文字按开关出现', () => {
    const { ctx, calls } = makeRecorder()
    drawVolumeOverlay(ctx, view, params())
    const rs = rects(calls)
    expect(rs[0].fillStyle).toBe(withAlpha(THEME.up, VOLUME_TIER_ALPHA[0]))
    expect(rs[1].fillStyle).toBe(withAlpha(THEME.down, VOLUME_TIER_ALPHA[0]))
    expect(rs[4].fillStyle).toBe(withAlpha(THEME.up, VOLUME_TIER_ALPHA[2]))
    const outlines = calls.filter((c) => c.fn === 'strokeRect')
    expect(outlines).toHaveLength(1)
    expect(outlines[0].strokeStyle).toBe(withAlpha(THEME.up, 1))
    // MA 折线：1 moveTo + 4 lineTo + stroke
    expect(calls.filter((c) => c.fn === 'moveTo')).toHaveLength(1)
    expect(calls.filter((c) => c.fn === 'lineTo')).toHaveLength(vis.length - 1)
    expect(calls.some((c) => c.fn === 'stroke')).toBe(true)
    // CLX 文字在最后一根柱顶上方
    const clx = calls.filter((c) => c.fn === 'fillText' && c.args[0] === 'CLX')
    expect(clx).toHaveLength(1)
    expect(clx[0].textAlign).toBe('center')
    expect(clx[0].args[1]).toBe(view.xAt(4) + BAR_W / 2)
    expect(clx[0].args[2] as number).toBeLessThan(rs[4].args[1] as number)
  })

  it('关闭 MA / CLX 后不再画折线与文字', () => {
    const { ctx, calls } = makeRecorder()
    drawVolumeOverlay(ctx, view, params({ showMa: false, showClimax: false }))
    expect(calls.filter((c) => c.fn === 'moveTo')).toHaveLength(0)
    expect(calls.filter((c) => c.fn === 'fillText')).toHaveLength(0)
    expect(rects(calls)).toHaveLength(vis.length)
  })

  it('minFilter 过滤小量 bar，但比例尺仍按全部可见 bar（最高柱高度不变）', () => {
    const { ctx, calls } = makeRecorder()
    drawVolumeOverlay(ctx, view, params({ minFilter: 500, showMa: false, showClimax: false }))
    const rs = rects(calls)
    expect(rs).toHaveLength(1)
    expect(rs[0].args[3]).toBeCloseTo(PLOT_H * VOLUME_OVERLAY_RATIO - 2, 6)
  })

  it('Pressure：三色按收盘位置，alpha 固定中档，无外框', () => {
    const { ctx, calls } = makeRecorder()
    drawVolumeOverlay(ctx, view, params({ colorMode: 'pressure', showMa: false, showClimax: false }))
    const rs = rects(calls)
    expect(rs[0].fillStyle).toBe(withAlpha(THEME.up, VOLUME_TIER_ALPHA[1]))
    expect(rs[1].fillStyle).toBe(withAlpha(THEME.down, VOLUME_TIER_ALPHA[1]))
    expect(rs[2].fillStyle).toBe(withAlpha(THEME.fpNeutral, VOLUME_TIER_ALPHA[1]))
    expect(rs[4].fillStyle).toBe(withAlpha(THEME.down, VOLUME_TIER_ALPHA[1])) // 收盘 101 在下 1/3，即使高潮量也不升亮
    expect(calls.filter((c) => c.fn === 'strokeRect')).toHaveLength(0)
  })

  it('Delta：按 delta 符号着色', () => {
    const { ctx, calls } = makeRecorder()
    drawVolumeOverlay(ctx, view, params({ colorMode: 'delta', showMa: false, showClimax: false }))
    const rs = rects(calls)
    expect(rs[0].fillStyle).toBe(withAlpha(THEME.up, VOLUME_TIER_ALPHA[1]))
    expect(rs[1].fillStyle).toBe(withAlpha(THEME.down, VOLUME_TIER_ALPHA[1]))
    expect(rs[2].fillStyle).toBe(withAlpha(THEME.fpNeutral, VOLUME_TIER_ALPHA[1]))
  })

  it('MA 序列按 startIdx 对齐（窗口平移后取全局序列的对应段）', () => {
    const { ctx, calls } = makeRecorder()
    // 假装可见窗口从全局第 3 根开始：ma[3..7] 全是 10 → 最后一根 1000 仍是高潮档
    const globalMa = new Float64Array([0, 0, 0, 10, 10, 10, 10, 10])
    drawVolumeOverlay(ctx, view, params({ ma: globalMa, startIdx: 3, showMa: false, showClimax: false }))
    expect(rects(calls)[4].fillStyle).toBe(withAlpha(THEME.up, VOLUME_TIER_ALPHA[2]))
  })
})

/* ---------- 引擎接线（记录型 Canvas2D 替身） ---------- */

function makeCanvas(clientWidth = 900, clientHeight = 500) {
  const { ctx, calls } = makeRecorder()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '', cursor: '' },
    getContext: () => ctx,
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
    setAttribute: () => {},
  }
  return { canvas, calls }
}

let pending: FrameRequestCallback | null = null

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  const g = globalThis as Record<string, unknown>
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pending = cb
    return 1
  }
  g.cancelAnimationFrame = () => {
    pending = null
  }
  g.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} }
})

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

describe('引擎接线：showVolumeOverlay', () => {
  const T0 = 1_700_000_000
  const bars = () => [
    bar(T0, 100.0, 100.02, 100.0, 100.02, 40, 4),
    bar(T0 + 60, 100.02, 100.04, 100.01, 100.01, 60, -6),
    bar(T0 + 120, 100.01, 100.05, 100.0, 100.05, 30, 2),
    bar(T0 + 180, 100.05, 100.05, 100.0, 100.0, 90, -9),
  ]

  it('默认关：不画量柱；打开后量柱落在主图底部 20%（主图高 = 画布高 − 时间轴）', () => {
    const off = makeCanvas()
    const e0 = new OrderflowChartEngine({ barWidthDefault: 80, showHeatmap: false })
    e0.attach(off.canvas as unknown as HTMLCanvasElement)
    e0.setBars(bars(), 0.01)
    pumpFrame()
    const offMa = off.calls.filter((c) => c.fn === 'fillText' && c.args[0] === 'CLX')
    expect(offMa).toHaveLength(0)
    e0.detach()

    const on = makeCanvas()
    const e1 = new OrderflowChartEngine({ barWidthDefault: 80, showHeatmap: false, showVolumeOverlay: true, volumeMaPeriod: 2 })
    e1.attach(on.canvas as unknown as HTMLCanvasElement)
    e1.setBars(bars(), 0.01)
    pumpFrame()
    const mainH = 500 - 20 // axisHeight 默认 20
    const bandTop = mainH * (1 - VOLUME_OVERLAY_RATIO)
    // 贴着主图底边的量柱：y + h == mainH（足迹格/影线不会贴到底边这么准）
    const bottomRects = on.calls.filter((c) => {
      if (c.fn !== 'fillRect') return false
      const [, y, , h] = c.args as number[]
      return Math.abs(y + h - mainH) < 1e-6 && y >= bandTop
    })
    expect(bottomRects).toHaveLength(4)
    // setOptions 关掉后下一帧不再画
    on.calls.length = 0
    e1.setOptions({ showVolumeOverlay: false })
    pumpFrame()
    expect(on.calls.some((c) => c.fn === 'fillRect' && Math.abs((c.args[1] as number) + (c.args[3] as number) - mainH) < 1e-6 && (c.args[1] as number) >= bandTop)).toBe(false)
    e1.detach()
  })
})
