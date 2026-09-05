// render/large-trades.test.ts —— Large Trades 纯布局 + 落笔调用直测（CERE-346 判据）。
// 与 engine.render.test.ts 的区别：这里不经引擎，直接喂 view/prints/opts，断言半径、窗口、标签、
// 以及记录型 Canvas2D 替身上 Flat / 3D / 三种 shape 的调用差异。

import { describe, expect, it } from 'vitest'
import { fmtNotional, withAlpha } from '../paint'
import type { BigPrint, FootprintBar } from '../types'
import {
  AUTO_MIN_PERCENTILE,
  AUTO_WHALE_PERCENTILE,
  BUBBLE_LABEL_MIN_RADIUS,
  BUBBLE_RADIUS_MAX,
  BUBBLE_RADIUS_MIN,
  FLAT_ALPHA,
  LARGE_TRADE_COLORS,
  WHALE_ALPHA,
  bubbleRadius,
  drawLargeTrades,
  layoutLargeTrades,
  percentile,
  resolveWindow,
  type LargeTradesOpts,
  type LargeTradesView,
} from './large-trades'

const T0 = 1_700_000_000

function bar(i: number): FootprintBar {
  const p = 100 + i * 0.01
  return {
    time: T0 + i * 60,
    open: p,
    high: p + 0.02,
    low: p - 0.02,
    close: p,
    levels: [{ price: p, bidVolume: 1, askVolume: 1 }],
    totalVolume: 2,
    delta: 0,
    bidVolume: 1,
    askVolume: 1,
    pocPrice: p,
    pocVolume: 2,
  }
}

/** 4 根可见 bar；x = 100 + i×80（bar 中心 140 + i×80）；y：price 100 → 200，每 +1 向上 100px，plotH 400 */
function view(n = 4): LargeTradesView & { t: { fpText: string } } {
  const vis = Array.from({ length: n }, (_, i) => bar(i))
  return { vis, plotH: 400, barW: 80, xAt: (i) => 100 + i * 80, y: (price) => 200 - (price - 100) * 100, t: { fpText: '#f2f2f2' } }
}

function opts(over: Partial<LargeTradesOpts> = {}): LargeTradesOpts {
  return {
    style: 'flat',
    shape: 'circle',
    bubbleScale: 1,
    minNotional: 0,
    maxNotional: 0,
    minLots: 0,
    showLabels: true,
    whaleThreshold: 0,
    bubblesPerBar: 3,
    ...over,
  }
}

function print(barIdx: number, size: number, side: 'buy' | 'sell' = 'buy', price = 100): BigPrint {
  return { barTime: T0 + barIdx * 60, price, size, side }
}

type Call = { fn: string; args: unknown[]; fillStyle?: unknown; strokeStyle?: unknown; lineWidth?: number; font?: string }

/** 记录型 Canvas2D 替身：fill/stroke/fillText 额外带出调用时刻的样式，createRadialGradient 返回可 addColorStop 的哑对象 */
function recorder() {
  const calls: Call[] = []
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args })
    }
  const ctx = {
    fillStyle: '' as unknown,
    strokeStyle: '' as unknown,
    lineWidth: 0,
    font: '',
    textAlign: '',
    textBaseline: '',
    beginPath: rec('beginPath'),
    closePath: rec('closePath'),
    arc: rec('arc'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    fill: (...args: unknown[]) => calls.push({ fn: 'fill', args, fillStyle: ctx.fillStyle }),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, font: ctx.font }),
    createRadialGradient: (...args: unknown[]) => {
      calls.push({ fn: 'createRadialGradient', args })
      return { addColorStop: rec('addColorStop') }
    },
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const names = (calls: Call[]) => calls.map((c) => c.fn)
const count = (calls: Call[], fn: string) => calls.filter((c) => c.fn === fn).length

describe('percentile / resolveWindow', () => {
  it('线性插值分位数：q=0.8 落在第 4、5 项之间；q=1 = 最大；空数组 = 0', () => {
    expect(percentile([10, 20, 30, 40, 50], 0.8)).toBeCloseTo(42)
    expect(percentile([10, 20, 30, 40, 50], 1)).toBe(50)
    expect(percentile([10, 20, 30, 40, 50], 0)).toBe(10)
    expect(percentile([7], 0.5)).toBe(7)
    expect(percentile([], 0.8)).toBe(0)
  })
  it('自动窗口 = 可见成交 80 / 100 分位，whale = 95 分位；显式值（> 0）原样使用', () => {
    const asc = [1e4, 2e4, 3e4, 4e4, 5e4, 6e4, 7e4, 8e4, 9e4, 1e5]
    const auto = resolveWindow(asc, { minNotional: 0, maxNotional: 0, whaleThreshold: 0 })
    expect(auto.min).toBeCloseTo(percentile(asc, AUTO_MIN_PERCENTILE))
    expect(auto.min).toBeCloseTo(82_000)
    expect(auto.max).toBe(1e5)
    expect(auto.whale).toBeCloseTo(percentile(asc, AUTO_WHALE_PERCENTILE))
    const manual = resolveWindow(asc, { minNotional: 25_000, maxNotional: 75_000, whaleThreshold: 60_000 })
    expect(manual).toEqual({ min: 25_000, max: 75_000, whale: 60_000 })
  })
  it('显式上限 + 自动下限：下限分位只统计 ≤ 上限的成交', () => {
    const asc = [1e4, 2e4, 3e4, 4e4, 5e4, 6e4, 7e4, 8e4, 9e4, 1e5]
    const w = resolveWindow(asc, { minNotional: 0, maxNotional: 50_000, whaleThreshold: 0 })
    expect(w.max).toBe(50_000)
    expect(w.min).toBeCloseTo(percentile([1e4, 2e4, 3e4, 4e4, 5e4], AUTO_MIN_PERCENTILE))
    expect(w.min).toBeCloseTo(42_000)
  })
})

describe('bubbleRadius：半径随 notional 对数单调', () => {
  const win = { min: 1e3, max: 1e6 }
  it('窗口两端 = 6 / 22px；对数等距的 notional 半径等距递增（严格单调）', () => {
    expect(bubbleRadius(1e3, win, 1)).toBeCloseTo(BUBBLE_RADIUS_MIN)
    expect(bubbleRadius(1e6, win, 1)).toBeCloseTo(BUBBLE_RADIUS_MAX)
    const r = [1e3, 1e4, 1e5, 1e6].map((n) => bubbleRadius(n, win, 1))
    for (let i = 1; i < r.length; i++) expect(r[i]).toBeGreaterThan(r[i - 1])
    // 每十倍 notional 半径 +16/3 px（log 归一）
    expect(r[1] - r[0]).toBeCloseTo(16 / 3)
    expect(r[2] - r[1]).toBeCloseTo(16 / 3)
    expect(r[3] - r[2]).toBeCloseTo(16 / 3)
    // 线性 notional 翻倍不会让半径翻倍——对数不是线性
    expect(bubbleRadius(2e3, win, 1) - bubbleRadius(1e3, win, 1)).toBeLessThan(2)
  })
  it('窗口外钳到端点；bubbleScale 线性放大；退化窗口（max ≤ min）取最大半径', () => {
    expect(bubbleRadius(1, win, 1)).toBeCloseTo(BUBBLE_RADIUS_MIN)
    expect(bubbleRadius(1e9, win, 1)).toBeCloseTo(BUBBLE_RADIUS_MAX)
    expect(bubbleRadius(1e6, win, 1.5)).toBeCloseTo(BUBBLE_RADIUS_MAX * 1.5)
    expect(bubbleRadius(1e3, win, 0.5)).toBeCloseTo(BUBBLE_RADIUS_MIN * 0.5)
    expect(bubbleRadius(5e4, { min: 5e4, max: 5e4 }, 1)).toBeCloseTo(BUBBLE_RADIUS_MAX)
  })
})

describe('layoutLargeTrades：窗口过滤 / 可见 bars / 双阈值 / 每 bar 上限', () => {
  it('显式窗口：notional 在 [min, max] 之外的不画，之内的按 bar x 中心 / 成交价 y 定位', () => {
    const prints = [print(0, 400), print(1, 600), print(2, 1000)] // notional 4e4 / 6e4 / 1e5
    const out = layoutLargeTrades(view(), prints, opts({ minNotional: 50_000, maxNotional: 90_000 }))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ notional: 60_000, side: 'buy', barIdx: 1, x: 100 + 80 + 40, y: 200 })
    // 边界含端点
    const edge = layoutLargeTrades(view(), prints, opts({ minNotional: 40_000, maxNotional: 100_000 }))
    expect(edge.map((b) => b.notional).sort((a, b) => a - b)).toEqual([40_000, 60_000, 100_000])
    // min > max 的窗口为空
    expect(layoutLargeTrades(view(), prints, opts({ minNotional: 90_000, maxNotional: 50_000 }))).toHaveLength(0)
  })
  it('自动窗口：只画可见成交 notional 前 20%（80 分位以上），最大者半径 22、下限者半径 6', () => {
    // 10 笔分散在 4 根 bar 上，size 100..1000 → notional 1e4..1e5；80 分位 = 82_000
    const prints = Array.from({ length: 10 }, (_, i) => print(i % 4, 100 * (i + 1)))
    const out = layoutLargeTrades(view(), prints, opts())
    expect(out.map((b) => b.notional).sort((a, b) => a - b)).toEqual([90_000, 100_000])
    const big = out.find((b) => b.notional === 100_000)!
    expect(big.r).toBeCloseTo(BUBBLE_RADIUS_MAX)
    const small = out.find((b) => b.notional === 90_000)!
    expect(small.r).toBeGreaterThan(BUBBLE_RADIUS_MIN)
    expect(small.r).toBeLessThan(BUBBLE_RADIUS_MAX)
  })
  it('只画可见 bars：barTime 不在 vis 里的成交忽略；主图外（y 越界）的不画', () => {
    const offscreen: BigPrint = { barTime: T0 + 99 * 60, price: 100, size: 900, side: 'buy' }
    expect(layoutLargeTrades(view(), [offscreen], opts())).toHaveLength(0)
    // price 110 → y = 200 − 1000 < 0：越出主图
    expect(layoutLargeTrades(view(), [print(0, 900, 'buy', 110)], opts({ minNotional: 1, maxNotional: 1e9 }))).toHaveLength(0)
    expect(layoutLargeTrades(view(), [print(0, 900)], opts())).toHaveLength(1)
  })
  it('双阈值：size < minLots 的成交不进候选（也不参与自动分位）；notional ≤ 0 的坏数据跳过', () => {
    const prints = [print(0, 50), print(1, 500), print(2, 5000)]
    const out = layoutLargeTrades(view(), prints, opts({ minLots: 100, minNotional: 1, maxNotional: 1e9 }))
    expect(out.map((b) => b.notional).sort((a, b) => a - b)).toEqual([50_000, 500_000])
    expect(layoutLargeTrades(view(), [print(0, 900, 'buy', 0)], opts())).toHaveLength(0)
  })
  it('每根 bar 上限 bubblesPerBar：同 bar 取 notional 最大的 N 笔，降序排列', () => {
    const prints = [print(0, 300), print(0, 900), print(0, 500), print(0, 700), print(0, 100)]
    const out = layoutLargeTrades(view(), prints, opts({ bubblesPerBar: 3, minNotional: 1, maxNotional: 1e9 }))
    expect(out.map((b) => b.notional)).toEqual([90_000, 70_000, 50_000])
    expect(layoutLargeTrades(view(), prints, opts({ bubblesPerBar: 0, minNotional: 1, maxNotional: 1e9 }))).toHaveLength(0)
  })
  it('whale：自动 = 95 分位以上；显式阈值原样比较', () => {
    const prints = Array.from({ length: 10 }, (_, i) => print(i % 4, 100 * (i + 1)))
    const auto = layoutLargeTrades(view(), prints, opts({ minNotional: 1 }))
    expect(auto.filter((b) => b.whale).map((b) => b.notional)).toEqual([100_000])
    const manual = layoutLargeTrades(view(), prints, opts({ minNotional: 1, whaleThreshold: 85_000 }))
    expect(manual.filter((b) => b.whale).map((b) => b.notional).sort((a, b) => a - b)).toEqual([90_000, 100_000])
  })
  it('空输入：无 prints 或无可见 bar → []', () => {
    expect(layoutLargeTrades(view(), [], opts())).toEqual([])
    expect(layoutLargeTrades(view(0), [print(0, 900)], opts())).toEqual([])
  })
})

describe('标签：半径 ≥ 12px 才写 fmtNotional', () => {
  const win = { minNotional: 1e3, maxNotional: 1e6 }
  it('窗口下限 6px 无标签；1e4（r≈11.3）无；2e4（r≈12.7）有；上限 22px 写 1.0M', () => {
    // price 100 → notional = size × 100
    const at = (notional: number) => layoutLargeTrades(view(), [print(0, notional / 100)], opts(win))[0]
    expect(at(1e3).label).toBeNull()
    const r1e4 = at(1e4)
    expect(r1e4.r).toBeLessThan(BUBBLE_LABEL_MIN_RADIUS)
    expect(r1e4.label).toBeNull()
    const r2e4 = at(2e4)
    expect(r2e4.r).toBeGreaterThanOrEqual(BUBBLE_LABEL_MIN_RADIUS)
    expect(r2e4.label).toBe(fmtNotional(2e4))
    expect(at(1e6).label).toBe('1.0M')
  })
  it('showLabels=false 一律无标签；bubbleScale 放大后原本不够大的气泡也能得到标签', () => {
    expect(layoutLargeTrades(view(), [print(0, 1e4)], opts({ ...win, showLabels: false }))[0].label).toBeNull()
    const scaled = layoutLargeTrades(view(), [print(0, 100)], opts({ ...win, bubbleScale: 1.5 }))[0]
    expect(scaled.r).toBeGreaterThanOrEqual(BUBBLE_LABEL_MIN_RADIUS)
    expect(scaled.label).toBe(fmtNotional(1e4))
  })
})

describe('drawLargeTrades：Flat / 3D / shape 的调用差异', () => {
  const win = { minNotional: 1, maxNotional: 1e9 }
  const two = [print(0, 900, 'buy'), print(1, 700, 'sell')]

  it('Flat：每颗气泡 arc + fill + stroke，绝不调用 createRadialGradient；买青蓝 / 卖红；lineWidth 复位 1', () => {
    const { ctx, calls } = recorder()
    const drawn = drawLargeTrades(ctx, view(), two, opts(win))
    expect(drawn).toHaveLength(2)
    expect(names(calls)).not.toContain('createRadialGradient')
    expect(count(calls, 'arc')).toBe(2)
    expect(count(calls, 'fill')).toBe(2)
    expect(count(calls, 'stroke')).toBe(2)
    const fills = calls.filter((c) => c.fn === 'fill').map((c) => c.fillStyle)
    expect(fills).toContain(withAlpha(LARGE_TRADE_COLORS.buy, WHALE_ALPHA)) // 900 = 可见前 5% → whale
    expect(fills).toContain(withAlpha(LARGE_TRADE_COLORS.sell, FLAT_ALPHA))
    expect((ctx as unknown as { lineWidth: number }).lineWidth).toBe(1)
  })
  it('3D：每颗气泡两次 createRadialGradient（主体 + 高光），高光是第二个 arc', () => {
    const { ctx, calls } = recorder()
    drawLargeTrades(ctx, view(), two, opts({ ...win, style: '3d' }))
    expect(count(calls, 'createRadialGradient')).toBe(4)
    expect(count(calls, 'addColorStop')).toBe(8)
    expect(count(calls, 'arc')).toBe(4) // 主体 2 + 高光 2
    expect(count(calls, 'fill')).toBe(4)
    // 主体渐变以气泡中心为外圆（args[3..5] = x, y, r）
    const body = calls.find((c) => c.fn === 'createRadialGradient')!
    expect(body.args.slice(3)).toEqual([140, 200, expect.any(Number)])
  })
  it('circle → arc；square → moveTo + 3×lineTo + closePath；triangle → moveTo + 2×lineTo + closePath（买顶点朝上 / 卖朝下）', () => {
    const circle = recorder()
    drawLargeTrades(circle.ctx, view(), [print(0, 900)], opts(win))
    expect(count(circle.calls, 'arc')).toBe(1)
    expect(names(circle.calls)).not.toContain('closePath')

    const square = recorder()
    drawLargeTrades(square.ctx, view(), [print(0, 900)], opts({ ...win, shape: 'square' }))
    expect(names(square.calls)).not.toContain('arc')
    expect(count(square.calls, 'moveTo')).toBe(1)
    expect(count(square.calls, 'lineTo')).toBe(3)
    expect(count(square.calls, 'closePath')).toBe(1)

    const tri = recorder()
    drawLargeTrades(tri.ctx, view(), [print(0, 900, 'buy'), print(1, 900, 'sell')], opts({ ...win, shape: 'triangle' }))
    expect(names(tri.calls)).not.toContain('arc')
    expect(count(tri.calls, 'moveTo')).toBe(2)
    expect(count(tri.calls, 'lineTo')).toBe(4)
    expect(count(tri.calls, 'closePath')).toBe(2)
    const apex = tri.calls.filter((c) => c.fn === 'moveTo').map((c) => c.args[1] as number)
    expect(apex[0]).toBeLessThan(200) // buy：顶点在中心之上（y 更小）
    expect(apex[1]).toBeGreaterThan(200) // sell：顶点在中心之下
  })
  it('标签：够大的气泡 fillText 写 fmtNotional（粗体等宽、fpText 色）；showLabels=false 不写字', () => {
    const on = recorder()
    drawLargeTrades(on.ctx, view(), [print(0, 900)], opts(win))
    const label = on.calls.find((c) => c.fn === 'fillText')!
    expect(label.args[0]).toBe(fmtNotional(90_000))
    expect(label.args.slice(1)).toEqual([140, 200])
    expect(label.font).toMatch(/^bold \d+px ui-monospace/)
    expect(label.fillStyle).toBe('#f2f2f2')

    const off = recorder()
    drawLargeTrades(off.ctx, view(), [print(0, 900)], opts({ ...win, showLabels: false }))
    expect(names(off.calls)).not.toContain('fillText')
  })
  it('无可画气泡时不触碰 ctx（其它图层的黄金快照不受影响）', () => {
    const { ctx, calls } = recorder()
    expect(drawLargeTrades(ctx, view(), [], opts())).toEqual([])
    expect(calls).toHaveLength(0)
    drawLargeTrades(ctx, view(), [print(0, 400)], opts({ minNotional: 1e9 }))
    expect(calls).toHaveLength(0)
  })
})
