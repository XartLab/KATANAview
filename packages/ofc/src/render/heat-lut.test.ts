// render/heat-lut.test.ts —— 订单簿热图调色板 LUT（CERE-334）直测。
//
// 覆盖：八套色带端点色值 + 中点插值（锚点等距线性插值）、Charting Library 兼容色系为常量表、
// 取索引公式 TS/WGSL 同式且 2D 取色（hex）与 GPU 读表（float）差 ≤ 1/255、强度公式、
// 格子标量出现阈值（格宽 ≥ 28 且行高 ≥ 12）、顶栏滑杆 0%（heatmapAlphaMax=0）不进入 renderHeatLayer。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from '../engine'
import { HEATMAP_SHADER } from '../vgpu-heatmap-renderer'
import type { FootprintBar, OrderBook } from '../types'
import {
  HEAT_LABEL_MIN_CELL_W,
  HEAT_LABEL_MIN_ROW_H,
  HEAT_LUT_SIZE,
  HEAT_LUT_STRIDE,
  HEAT_LUT_WGSL,
  HEAT_RAMP_ANCHORS,
  HEAT_RAMP_LUTS,
  HEAT_RAMPS,
  HEAT_SCHEMES,
  HEAT_SIDE_SCHEMES,
  buildHeatLut,
  flatHeatLut,
  heatIntensity,
  heatLabelsVisible,
  heatLutHex,
  heatLutIndex,
  heatLutPairFor,
  heatWallThreshold,
  normalizeHeatScheme,
  parseCssRgb,
  sampleHeatLut,
} from './heat-lut'

/** 独立于实现的期望值：锚点等距，t 落在第 k 段按 (t·segs − k) 线性插值 */
function expectedAt(anchors: readonly string[], t: number): [number, number, number] {
  const stops = anchors.map((a) => parseCssRgb(a))
  const segs = stops.length - 1
  const pos = t * segs
  const k = Math.min(segs - 1, Math.floor(pos))
  const f = pos - k
  return [0, 1, 2].map((c) => stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f) as [number, number, number]
}

const EPS = 1 / 255

describe('八套色带 LUT', () => {
  it('恰好八套，每套 ≥ 5 个锚点，LUT 为 256 × 4 的 Float32Array', () => {
    expect(HEAT_RAMPS).toEqual(['viridis', 'thermal', 'ocean', 'plasma', 'inferno', 'cyanFire', 'greenGlow', 'magma'])
    for (const ramp of HEAT_RAMPS) {
      expect(HEAT_RAMP_ANCHORS[ramp].length, ramp).toBeGreaterThanOrEqual(5)
      expect(HEAT_RAMP_LUTS[ramp]).toBeInstanceOf(Float32Array)
      expect(HEAT_RAMP_LUTS[ramp].length).toBe(HEAT_LUT_SIZE * HEAT_LUT_STRIDE)
    }
  })

  it('端点色值 = 首/尾锚点；t=0.5 = 锚点线性插值（每套贴数字）', () => {
    for (const ramp of HEAT_RAMPS) {
      const anchors = HEAT_RAMP_ANCHORS[ramp]
      const lut = HEAT_RAMP_LUTS[ramp]
      const first = parseCssRgb(anchors[0])
      const last = parseCssRgb(anchors[anchors.length - 1])
      const lo = sampleHeatLut(lut, 0)
      const hi = sampleHeatLut(lut, 1)
      for (let c = 0; c < 3; c++) {
        expect(Math.abs(lo[c] - first[c]), `${ramp} t=0 ch${c}`).toBeLessThanOrEqual(EPS)
        expect(Math.abs(hi[c] - last[c]), `${ramp} t=1 ch${c}`).toBeLessThanOrEqual(EPS)
      }
      expect(heatLutHex(lut, 0).toUpperCase()).toBe(anchors[0].toUpperCase())
      expect(heatLutHex(lut, 1).toUpperCase()).toBe(anchors[anchors.length - 1].toUpperCase())
      // 中点：256 档里 t=0.5 落在下标 128（=128/255 ≈ 0.502），对照同一 t 的解析插值
      const idx = heatLutIndex(0.5)
      expect(idx).toBe(128)
      const want = expectedAt(anchors, idx / (HEAT_LUT_SIZE - 1))
      const got = sampleHeatLut(lut, 0.5)
      for (let c = 0; c < 3; c++) expect(Math.abs(got[c] - want[c]), `${ramp} mid ch${c}`).toBeLessThanOrEqual(EPS)
    }
  })

  it('viridis 端点/中点具体数值：#440154 → #21918C → #FDE725', () => {
    const lut = HEAT_RAMP_LUTS.viridis
    expect(heatLutHex(lut, 0)).toBe('#440154')
    expect(heatLutHex(lut, 1)).toBe('#fde725')
    // 5 锚点、t=128/255 ≈ 0.502 → 第 2 段起点稍偏右：与 #21918C 每通道差 ≤ 2/255
    const mid = sampleHeatLut(lut, 0.5)
    const anchor = parseCssRgb('#21918C')
    for (let c = 0; c < 3; c++) expect(Math.abs(mid[c] - anchor[c])).toBeLessThanOrEqual(2 / 255)
  })

  it('buildHeatLut 单调插值：两锚点黑→白时 t 与灰度线性一致', () => {
    const lut = buildHeatLut(['#000000', '#ffffff'])
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const [r, g, b] = sampleHeatLut(lut, t)
      const want = heatLutIndex(t) / (HEAT_LUT_SIZE - 1)
      expect(Math.abs(r - want)).toBeLessThanOrEqual(EPS)
      expect(g).toBe(r)
      expect(b).toBe(r)
    }
  })
})

describe('Charting Library 兼容色系（rg / by / br / mono）', () => {
  it('仍是合法 heatmapColorScheme 值，且落成常量表：bid/ask 表全档同色', () => {
    expect(HEAT_SIDE_SCHEMES).toEqual(['rg', 'by', 'br', 'mono'])
    expect(HEAT_SCHEMES).toHaveLength(12)
    const pair = heatLutPairFor('rg', { bid: '#26a69a', ask: '#ef5350' })
    for (const t of [0, 0.3, 0.77, 1]) {
      expect(heatLutHex(pair.bid, t)).toBe('#26a69a')
      expect(heatLutHex(pair.ask, t)).toBe('#ef5350')
    }
    const mono = heatLutPairFor('mono', { bid: '#4fc3f7', ask: '#4fc3f7' })
    expect(heatLutHex(mono.bid, 0.5)).toBe('#4fc3f7')
    expect(heatLutHex(mono.ask, 0.5)).toBe('#4fc3f7')
  })

  it('八套色带不分侧：bid 与 ask 是同一张表', () => {
    const pair = heatLutPairFor('thermal', { bid: '#000000', ask: '#ffffff' })
    expect(pair.bid).toBe(pair.ask)
    expect(pair.bid).toBe(HEAT_RAMP_LUTS.thermal)
  })

  it('文档键名别名归一：red-green → rg、blue-yellow → by、cyan-fire → cyanFire；未知值 → null', () => {
    expect(normalizeHeatScheme('red-green')).toBe('rg')
    expect(normalizeHeatScheme('blue-yellow')).toBe('by')
    expect(normalizeHeatScheme('blue-red')).toBe('br')
    expect(normalizeHeatScheme('cyan-fire')).toBe('cyanFire')
    expect(normalizeHeatScheme('green-glow')).toBe('greenGlow')
    expect(normalizeHeatScheme('viridis')).toBe('viridis')
    expect(normalizeHeatScheme('mono')).toBe('mono')
    expect(normalizeHeatScheme('rainbow')).toBeNull()
    expect(normalizeHeatScheme(42)).toBeNull()
  })

  it('parseCssRgb 接受 #rgb / #rrggbb / rgb() / rgba()，其余走 fallback', () => {
    expect(parseCssRgb('#fff')).toEqual([1, 1, 1])
    expect(parseCssRgb('rgb(255, 0, 0)')).toEqual([1, 0, 0])
    expect(parseCssRgb('rgba(0 128 255 / 0.5)')[2]).toBe(1)
    expect(parseCssRgb('nope', [0.1, 0.2, 0.3])).toEqual([0.1, 0.2, 0.3])
    expect(flatHeatLut('#808080')[0]).toBeCloseTo(128 / 255, 6)
  })
})

describe('GPU 与 2D 回退同 LUT', () => {
  it('取索引公式 floor(t·255 + 0.5)：TS 与着色器逐字同式，着色器原样嵌入并按 lut[] 取色', () => {
    expect(HEAT_LUT_WGSL).toContain('floor(clamp(intensity, 0.0, 1.0) * 255.0 + 0.5)')
    expect(HEATMAP_SHADER).toContain(HEAT_LUT_WGSL.trim())
    expect(HEATMAP_SHADER).toContain('var<storage, read> lut: array<vec4f>')
    expect(HEATMAP_SHADER).toContain('lut[entry].rgb')
    expect(HEATMAP_SHADER).toContain('select(0u, 256u, isAsk)')
    // 着色器不再带 bidR..askB 常量色：颜色只来自 LUT
    expect(HEATMAP_SHADER).not.toContain('bidR')
    for (let i = 0; i <= 1000; i++) {
      const t = i / 1000
      expect(heatLutIndex(t)).toBe(Math.floor(Math.min(1, Math.max(0, t)) * 255 + 0.5))
    }
    expect(heatLutIndex(-1)).toBe(0)
    expect(heatLutIndex(2)).toBe(255)
    expect(heatLutIndex(NaN)).toBe(0)
  })

  it('同一列数据两路取色 diff ≤ 1/255（贴数字）：2D fillStyle 十六进制 vs GPU 读表浮点，全 8 套 × 256 档', () => {
    let worst = 0
    let worstAt = ''
    for (const ramp of HEAT_RAMPS) {
      const lut = HEAT_RAMP_LUTS[ramp]
      for (let i = 0; i < HEAT_LUT_SIZE; i++) {
        const t = i / (HEAT_LUT_SIZE - 1)
        const gpu = sampleHeatLut(lut, t) // 着色器 lut[heat_lut_index(t)]
        const css = parseCssRgb(heatLutHex(lut, t)) // 2D 光栅 fillStyle
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(gpu[c] - css[c])
          if (d > worst) {
            worst = d
            worstAt = `${ramp}[${i}].${'rgb'[c]}`
          }
        }
      }
    }
    // 只差 8-bit 量化（≤ 0.5/255）；打印最差项供票评论贴数
    expect(worst, `worst diff ${worst.toFixed(6)} at ${worstAt}`).toBeLessThanOrEqual(1 / 255)
    expect(worst).toBeLessThanOrEqual(0.5 / 255 + 1e-9)
  })

  it('强度公式：区间下限以下 → 0；区间内 sqrt 线性归一；上限钳 1', () => {
    expect(heatIntensity(0, 0, 100)).toBe(0)
    expect(heatIntensity(50, 50, 100)).toBe(0)
    expect(heatIntensity(25, 0, 100)).toBeCloseTo(0.5, 9)
    expect(heatIntensity(75, 50, 100)).toBeCloseTo(Math.sqrt(0.5), 9)
    expect(heatIntensity(1e9, 0, 100)).toBe(1)
    expect(heatIntensity(10, 0, 0)).toBe(0) // 空区间不画
    expect(heatIntensity(10, 100, 50)).toBe(0) // 反转区间不画
  })
})

describe('格子标量出现阈值', () => {
  it('格宽 ≥ 28px 且行高 ≥ 12px 才标量', () => {
    expect(HEAT_LABEL_MIN_CELL_W).toBe(28)
    expect(HEAT_LABEL_MIN_ROW_H).toBe(12)
    expect(heatLabelsVisible(28, 12)).toBe(true)
    expect(heatLabelsVisible(80, 20)).toBe(true)
    expect(heatLabelsVisible(27.9, 12)).toBe(false)
    expect(heatLabelsVisible(28, 11.9)).toBe(false)
    expect(heatLabelsVisible(22, 8)).toBe(false)
  })

  it('墙格阈值 = p90（ceil(p·n) − 1 名次）；空集无墙', () => {
    expect(heatWallThreshold([])).toBe(Infinity)
    expect(heatWallThreshold([5])).toBe(5)
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(heatWallThreshold(ten)).toBe(9)
    expect(heatWallThreshold(ten, 1)).toBe(10)
  })
})

/* ---------- 顶栏滑杆 0% → 不调用 renderHeatLayer（引擎级，最小 canvas 替身） ---------- */

type Call = { fn: string; args: unknown[] }

function makeCanvas(clientWidth = 900, clientHeight = 500) {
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
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '' },
    getContext: () => ctx,
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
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
  vi.stubGlobal('document', {
    createElement: (tag: string) =>
      tag === 'canvas' ? { width: 300, height: 150, getContext: () => makeCanvas().canvas.getContext(), setAttribute: () => {}, style: {} } : null,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000

function makeBars(n: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.02
    const levels = [0, 1, 2, 3, 4].map((k) => ({ price: Number((base + k * TICK).toFixed(4)), bidVolume: 10 + k, askVolume: 12 + k }))
    bars.push({
      time: T0 + i * 60,
      open: levels[1].price,
      high: levels[4].price,
      low: levels[0].price,
      close: levels[3].price,
      levels,
      totalVolume: 120,
      delta: 10,
      bidVolume: 60,
      askVolume: 70,
      pocPrice: levels[2].price,
      pocVolume: 26,
    })
  }
  return bars
}

function makeBook(mid: number): OrderBook {
  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let k = 1; k <= 4; k++) {
    bids.push([Number((mid - k * TICK).toFixed(4)), 100 * k])
    asks.push([Number((mid + k * TICK).toFixed(4)), 90 * k])
  }
  return { bids, asks }
}

describe('顶栏可见度滑杆 0%', () => {
  it('heatmapAlphaMax=0 → draw() 不调用 renderHeatLayer；调回 >0 → 调用', () => {
    const { canvas } = makeCanvas()
    const engine = new OrderflowChartEngine({ heatmapAlphaMax: 0 })
    const spy = vi.spyOn(engine as unknown as { renderHeatLayer: () => void }, 'renderHeatLayer')
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(8)
    engine.setBars(bars, TICK)
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    engine.setLast(bars[7].close)
    pumpFrame()
    expect(spy).not.toHaveBeenCalled()

    engine.setOptions({ heatmapAlphaMax: 0.78 })
    pumpFrame()
    expect(spy).toHaveBeenCalledTimes(1)

    engine.setOptions({ heatmapAlphaMax: 0 }) // 滑杆再拖回 0
    pumpFrame()
    expect(spy).toHaveBeenCalledTimes(1)
    // showHeatmap 开关独立保留：alpha>0 但 showHeatmap=false 同样不进入
    engine.setOptions({ heatmapAlphaMax: 0.5, showHeatmap: false })
    pumpFrame()
    expect(spy).toHaveBeenCalledTimes(1)
    engine.detach()
  })
})
