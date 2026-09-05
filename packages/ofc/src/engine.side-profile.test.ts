// engine.side-profile.test.ts —— Side profile（CERE-332）的引擎级无头回归（记录型 Canvas2D 替身，断言"画了什么"）：
//   默认关：绘图区宽不变、无 profile 调用；开：绘图区右缘缩 round(plotW × 12%)、bar 右对齐到缩后右缘、profile 条落在 [缩后右缘, 轴左缘)；
//   宽度 % 钳 6–20 且改变缩量；profileBar=active 随 hover 切换锚定 bar（移入 profile 区保持、离开画布回最新）；
//   悬停 profile 行 → 该档 cell tooltip；五种 type 的条颜色；VRVP 与 side profile 并存时 VRVP 停在缩后右缘。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { FOOTPRINT_PALETTES } from './options'
import { withAlpha } from './paint'
import { SIDE_PROFILE_ALPHA, SIDE_PROFILE_POC_ALPHA } from './render/side-profile'
import type { FootprintBar } from './types'
import { VRVP_POC_GOLD } from './volume-profile'

type Call = { fn: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; textAlign?: string }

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
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, textAlign: ctx.textAlign }),
    beginPath: rec('beginPath'),
    moveTo: (...args: unknown[]) => calls.push({ fn: 'moveTo', args, strokeStyle: ctx.strokeStyle }),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  return { ctx, calls }
}

function makeCanvas(clientWidth = 900, clientHeight = 500) {
  const { ctx, calls } = makeRecorder()
  const listeners = new Map<string, EventListener>()
  const canvas = {
    width: 300,
    height: 150,
    clientWidth,
    clientHeight,
    style: { touchAction: '', cursor: '' },
    getContext: () => ctx,
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: clientWidth, height: clientHeight }),
    setPointerCapture: () => {},
    setAttribute: () => {},
  }
  return { canvas, calls, listeners }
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

const TICK = 0.01
const T0 = 1_700_000_000

function bar(time: number, levels: Array<[number, number, number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: oc ? oc[0] : prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: oc ? oc[1] : prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 与黄金快照同一组四根 bar：最新 bar（#3）总量 2/17/18/4，POC 100.01；#0 总量 10/30/10，POC 100.01 */
function scenarioBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]], [100.02, 100.0]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4], [100.01, 3, 3]], [100.01, 100.04]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]], [100.05, 100.03]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9], [100.0, 0, 4]], [100.03, 100.0]),
  ]
}

function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas()
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  engine.setBars(scenarioBars(), TICK)
  engine.setLast(100.025)
  pumpFrame()
  return { engine, ...made }
}

/** 900×500 / axisWidth 64 → 绘图区 836；12% → 100px profile → 缩后右缘 736 */
const FULL_PLOT_W = 836
const PROFILE_W = 100
const BARS_RIGHT = FULL_PLOT_W - PROFILE_W
const PROFILE_MAX_LEN = PROFILE_W - 4 - 1 // 95

/** profile 区内（[x0, x1)）、主图高度内的行条 fillRect（VA 淡底 / 悬停高亮从 x0 + 1 起、贯穿区宽，剔除） */
const profileRects = (calls: Call[], x0 = BARS_RIGHT, x1 = FULL_PLOT_W) =>
  calls.filter(
    (c) =>
      c.fn === 'fillRect' &&
      (c.args[0] as number) > x0 + 1 &&
      (c.args[0] as number) + (c.args[2] as number) <= x1 &&
      (c.args[1] as number) < 480 &&
      (c.args[1] as number) >= 0,
  )
/** 影线 moveTo 的 x（每根 bar 一条，画在 chip 之下） */
const wickXs = (calls: Call[]) => calls.filter((c) => c.fn === 'moveTo' && c.strokeStyle && (c.strokeStyle.startsWith('rgba(38, 166, 154') || c.strokeStyle.startsWith('rgba(239, 83, 80'))).map((c) => c.args[0] as number)

describe('Side profile（CERE-332）', () => {
  it('默认关：绘图区宽不变（最后一根影线 x = 796.5），无 profile 角标', () => {
    const { engine, calls } = mount()
    expect(wickXs(calls)).toEqual([556.5, 636.5, 716.5, 796.5])
    expect(calls.some((c) => c.fn === 'fillText' && c.args[0] === 'VOL')).toBe(false)
    engine.detach()
  })

  it('开：绘图区右缘缩 round(836 × 12%) = 100 → 影线整体左移 100；profile 条落在 [736, 836)；角标 VOL；价格轴仍在 836', () => {
    const { engine, calls } = mount({ showProfile: true })
    expect(wickXs(calls)).toEqual([456.5, 536.5, 616.5, 696.5])
    // 最新 bar（#3）总量 2/17/18/4 → 条长 11/90/95/21（按自身最大 18 归一），贴轴向左
    const widths = profileRects(calls).map((c) => c.args[2] as number).sort((a, b) => a - b)
    expect(widths).toEqual([11, 21, 90, PROFILE_MAX_LEN])
    const poc = profileRects(calls).find((c) => c.args[2] === PROFILE_MAX_LEN)!
    expect(poc.args[0]).toBe(FULL_PLOT_W - PROFILE_MAX_LEN)
    expect(poc.fillStyle).toBe(withAlpha('#9598a1', SIDE_PROFILE_POC_ALPHA))
    // POC 金框
    expect(calls.some((c) => c.fn === 'strokeRect' && c.strokeStyle === VRVP_POC_GOLD && c.args[0] === FULL_PLOT_W - PROFILE_MAX_LEN + 0.5)).toBe(true)
    // 角标 + 分隔线
    expect(calls.find((c) => c.fn === 'fillText' && c.args[0] === 'VOL')).toMatchObject({ args: ['VOL', FULL_PLOT_W - 4, 4], textAlign: 'right' })
    expect(calls.some((c) => c.fn === 'moveTo' && c.args[0] === BARS_RIGHT + 0.5 && c.args[1] === 0)).toBe(true)
    // 价格轴列仍从 836 起（bg 填充 836..900）
    expect(calls.some((c) => c.fn === 'fillRect' && c.args[0] === FULL_PLOT_W && c.args[2] === 64)).toBe(true)
    engine.detach()
  })

  it('profileWidthPct 钳到 6–20：6% → 50px；100 → 20% = 167px；非法值忽略', () => {
    const { engine, calls } = mount({ showProfile: true, profileWidthPct: 6 })
    expect(wickXs(calls)[3]).toBe(FULL_PLOT_W - 50 - 80 + 40 + 0.5)
    calls.length = 0
    engine.setOptions({ profileWidthPct: 100 })
    pumpFrame()
    expect(wickXs(calls)[3]).toBe(FULL_PLOT_W - 167 - 80 + 40 + 0.5)
    calls.length = 0
    engine.setOptions({ profileWidthPct: Number.NaN })
    pumpFrame()
    expect(wickXs(calls)[3]).toBe(FULL_PLOT_W - 167 - 80 + 40 + 0.5)
    calls.length = 0
    engine.setOptions({ showProfile: false })
    pumpFrame()
    expect(wickXs(calls)[3]).toBe(796.5)
    engine.detach()
  })

  it('profileBar=active：随 hover 切到 #0（条长 32/95/32），移入 profile 区保持，离开画布回最新', () => {
    const { engine, calls, listeners } = mount({ showProfile: true, profileBar: 'active' })
    const move = (x: number, y: number) => listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event)
    // 无 hover → 最新 bar
    expect(profileRects(calls).map((c) => c.args[2]).sort()).toEqual([11, 21, 90, 95].sort())
    // hover 第 0 根（xAt(0) = 736 − 320 = 416，中心 456）→ #0 总量 10/30/10
    calls.length = 0
    move(456, 200)
    pumpFrame()
    expect(profileRects(calls).map((c) => c.args[2] as number).sort((a, b) => a - b)).toEqual([32, 32, 95])
    expect(calls.some((c) => c.fn === 'fillText' && String(c.args[0]).startsWith('Bar #0 · '))).toBe(true)
    // 移入 profile 区（x 790）→ 锚点保持 #0
    calls.length = 0
    move(790, 200)
    pumpFrame()
    expect(profileRects(calls).map((c) => c.args[2] as number).sort((a, b) => a - b)).toEqual([32, 32, 95])
    // 离开画布 → 回最新
    calls.length = 0
    listeners.get('pointerleave')!({ pointerId: 1, pointerType: 'mouse' } as unknown as Event)
    pumpFrame()
    expect(profileRects(calls).map((c) => c.args[2] as number).sort((a, b) => a - b)).toEqual([11, 21, 90, 95])
    engine.detach()
  })

  it('profileBar=latest：hover 别的 bar 不改锚定', () => {
    const { engine, calls, listeners } = mount({ showProfile: true })
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 456, clientY: 200 } as unknown as Event)
    pumpFrame()
    expect(profileRects(calls).map((c) => c.args[2] as number).sort((a, b) => a - b)).toEqual([11, 21, 90, 95])
    engine.detach()
  })

  it('悬停 profile 行：行高亮 + 横线到轴 + 该档 cell tooltip（Profile · Bar #3 / Price level 100.01）', () => {
    const { engine, calls, listeners } = mount({ showProfile: true })
    const poc = profileRects(calls).find((c) => c.args[2] === PROFILE_MAX_LEN)!
    const rowY = poc.args[1] as number
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 790, clientY: rowY + 2 } as unknown as Event)
    pumpFrame()
    const texts = calls.filter((c) => c.fn === 'fillText').map((c) => c.args[0])
    // 引擎从 last=100.025 推得 tick 0.005 → 价格 3 位小数（与价格轴刻度 / 黄金快照同口径）
    expect(texts).toContain('Profile · Bar #3')
    expect(texts).toContain('Price level 100.010')
    expect(texts).toContain('Imbalance ratio 4.5× Sell')
    expect(texts).toContain('Aggressor side Balanced')
    // 横向虚线贯穿到轴左缘 836；无竖向十字线（moveTo x = 790.5 不存在）
    expect(calls.some((c) => c.fn === 'lineTo' && c.args[0] === FULL_PLOT_W && Math.abs((c.args[1] as number) - (rowY + 2.5)) < 1e-6)).toBe(true)
    expect(calls.some((c) => c.fn === 'moveTo' && c.args[0] === 790.5)).toBe(false)
    // 不画 bar tooltip
    expect(texts.some((t) => String(t).startsWith('Bar #'))).toBe(false)
    engine.detach()
  })

  it('五种 type：delta 双色、bidAsk 左卖右买、trades/time 走 accent、volume 走 text', () => {
    const pal = FOOTPRINT_PALETTES.default
    const withTrades = scenarioBars().map((b) => ({ ...b, levels: b.levels.map((l, j) => ({ ...l, trades: 1 + j * 3, dwellMs: 400 * (1 + j) })) }))
    const run = (profileType: 'volume' | 'delta' | 'bidAsk' | 'trades' | 'time') => {
      const made = makeCanvas()
      const engine = new OrderflowChartEngine({ barWidthDefault: 80, showProfile: true, profileType })
      engine.attach(made.canvas as unknown as HTMLCanvasElement)
      engine.setBars(withTrades, TICK)
      engine.setLast(100.025)
      pumpFrame()
      const rects = profileRects(made.calls)
      engine.detach()
      return { rects, label: made.calls.find((c) => c.fn === 'fillText' && ['VOL', 'Δ', 'B×A', 'TRD', 'TIME'].includes(String(c.args[0])))?.args[0] }
    }
    const vol = run('volume')
    expect(vol.label).toBe('VOL')
    expect(new Set(vol.rects.map((c) => c.fillStyle))).toEqual(new Set([withAlpha('#9598a1', SIDE_PROFILE_ALPHA), withAlpha('#9598a1', SIDE_PROFILE_POC_ALPHA)]))

    const d = run('delta')
    expect(d.label).toBe('Δ')
    // #3：100.02 Δ−13（卖，最长 95）/ 100.00 Δ+4（买 29）；100.03 / 100.01 Δ=0 不画
    expect(d.rects.map((c) => [c.args[2], c.fillStyle])).toEqual(
      expect.arrayContaining([
        [95, withAlpha(pal.sell, SIDE_PROFILE_ALPHA)],
        [29, withAlpha(pal.buy, SIDE_PROFILE_ALPHA)],
      ]),
    )
    expect(d.rects).toHaveLength(2)

    const ba = run('bidAsk')
    expect(ba.label).toBe('B×A')
    // 100.02：bw 90 → 卖 79 在左（x 746）、买 11 在右（x 825）
    const sell = ba.rects.find((c) => c.args[2] === 79)!
    const buy = ba.rects.find((c) => c.args[2] === 11 && c.args[1] === sell.args[1])!
    expect(sell.args[0]).toBe(FULL_PLOT_W - 90)
    expect(sell.fillStyle).toBe(withAlpha(pal.sell, SIDE_PROFILE_ALPHA))
    expect(buy.args[0]).toBe(FULL_PLOT_W - 11)
    expect(buy.fillStyle).toBe(withAlpha(pal.buy, SIDE_PROFILE_ALPHA))

    const tr = run('trades')
    expect(tr.label).toBe('TRD')
    // trades 1/4/7/10（按档序）→ 100.00 档 10 最长
    expect(tr.rects.map((c) => c.args[2] as number).sort((a, b) => a - b)).toEqual([10, 38, 67, 95])
    expect(new Set(tr.rects.map((c) => c.fillStyle))).toEqual(new Set([withAlpha('#e0b84c', SIDE_PROFILE_ALPHA), withAlpha('#e0b84c', SIDE_PROFILE_POC_ALPHA)]))

    const tm = run('time')
    expect(tm.label).toBe('TIME')
    // dwellMs 400/800/1200/1600 → 24/48/71/95
    expect(tm.rects.map((c) => c.args[2] as number).sort((a, b) => a - b)).toEqual([24, 48, 71, 95])
  })

  it('setOptions 非法枚举忽略；type 切换即时生效', () => {
    const { engine, calls } = mount({ showProfile: true })
    calls.length = 0
    engine.setOptions({ profileType: 'nope' as never, profileBar: 'x' as never })
    pumpFrame()
    expect(calls.some((c) => c.fn === 'fillText' && c.args[0] === 'VOL')).toBe(true)
    calls.length = 0
    engine.setOptions({ profileType: 'bidAsk' })
    pumpFrame()
    expect(calls.some((c) => c.fn === 'fillText' && c.args[0] === 'B×A')).toBe(true)
    engine.detach()
  })

  it('与 VRVP 并存：VRVP 侧栏停在缩后的绘图区右缘（≤ 736），side profile 在其右侧', () => {
    const { engine, calls } = mount({ showProfile: true, showVolumeProfile: true, showVrvpPocLine: false, showVrvpNodes: false })
    // VRVP POC 金带（alpha 0.55 填充）右缘 = 736
    const vrvpPoc = calls.find((c) => c.fn === 'fillRect' && c.fillStyle === withAlpha(VRVP_POC_GOLD, 0.55))!
    expect((vrvpPoc.args[0] as number) + (vrvpPoc.args[2] as number)).toBe(BARS_RIGHT)
    expect(profileRects(calls).length).toBe(4)
    engine.detach()
  })
})
