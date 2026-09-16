// engine.viewport-stability.test.ts —— 价格轴稳定化 + LOD 迟滞的多帧回归。
//
// 两个被真机实测报差的视觉缺陷：
//  1) 「价格轴抖动」：现价每 tick 都动，旧实现每帧按「可见 bar 高低 + 现价 + 4% padding」重算
//     价格窗口，于是价格轴刻度和全部行的 y 逐帧微移。
//     真机口径（1600×900、AAPL fixture、默认工作区、订单流图 786×460）：取价格轴右侧 80px 条带，
//     逐行判断有无文字像素得到行签名，每 200ms 采一次连采 20 秒 —— 修前 19 次位置变化（约每秒 1 次）、
//     16 种不同签名、标签条数在 8～18 之间来回摆。
//  2) 「OFC LOD 文字消失」：窗口一动，行高（cellH）跟着动，一旦在 LOD 阈值附近来回越界，
//     簇内数字就逐帧出现-消失。
//
// 断言方式：录制 ctx 调用流水，比较相邻帧的价格轴刻度文本与簇内数字文本是否稳定。
// 不是像素快照——断言的是「多帧之间画出来的东西没有自己在变」。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { lodOf } from './render/footprint-layout'
import type { FootprintBar } from './types'

type Call = { fn: string; args: unknown[]; font?: string }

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
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, font: ctx.font }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
    createRadialGradient: (...args: unknown[]) => {
      calls.push({ fn: 'createRadialGradient', args })
      return { addColorStop: () => {} }
    },
  }
  return { ctx, calls }
}

function makeCanvas(clientWidth = 900, clientHeight = 500) {
  const { ctx, calls } = makeRecorder()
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
  return { canvas, ctx, calls }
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

function makeBars(n: number): FootprintBar[] {
  const bars: FootprintBar[] = []
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.02
    const levels = [0, 1, 2, 3, 4].map((k) => ({
      price: Number((base + k * TICK).toFixed(4)),
      bidVolume: 10 + k,
      askVolume: 12 + k,
    }))
    bars.push({
      time: T0 + i * 60,
      open: levels[1].price,
      high: levels[4].price,
      low: levels[0].price,
      close: levels[3].price,
      levels,
      totalVolume: levels.reduce((s, l) => s + l.bidVolume + l.askVolume, 0),
      delta: levels.reduce((s, l) => s + l.askVolume - l.bidVolume, 0),
      bidVolume: levels.reduce((s, l) => s + l.bidVolume, 0),
      askVolume: levels.reduce((s, l) => s + l.askVolume, 0),
      pocPrice: levels[2].price,
      pocVolume: levels[2].bidVolume + levels[2].askVolume,
    })
  }
  return bars
}

/**
 * 价格轴刻度文本（引擎用 toFixed 输出价格，取形如 100.12 的数字串）。
 * 排除右缘现价徽标——它本来就该跟着现价走，不属于「轴抖动」。
 */
function axisLabels(calls: Call[], last: number): string[] {
  return calls
    .filter((c) => c.fn === 'fillText' && /^\d+\.\d+$/.test(String(c.args[0])))
    .filter((c) => Math.abs(Number(c.args[0]) - last) > 1e-9)
    // 刻度文本 + 其 y 像素位置：只比文本会漏掉「标签没变但整条轴在滑」的抖动
    .map((c) => `${String(c.args[0])}@${Number(c.args[2]).toFixed(3)}`)
}

function textCount(calls: Call[]): number {
  return calls.filter((c) => c.fn === 'fillText').length
}

/** 复制 bar 数组并把最后一根（进行中 bar）的高/低按现价扩张——真实 live bar 的行为 */
function withLiveLast(bars: FootprintBar[], last: number): FootprintBar[] {
  const out = bars.slice()
  const b = out[out.length - 1]
  out[out.length - 1] = {
    ...b,
    close: last,
    high: Math.max(b.high, last),
    low: Math.min(b.low, last),
  }
  return out
}

describe('价格窗口稳定化（价格轴抖动）', () => {
  it('进行中 bar 的高低随现价小幅扩张时，价格轴刻度与其像素位置逐帧不变', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ barWidthDefault: 80 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(8)
    const baseHigh = bars[bars.length - 1].high

    const frames: string[][] = []
    // 现价逐帧顶高进行中 bar 的 high —— 旧实现下窗口每帧跟着涨，价格轴整条在滑
    for (const step of [0, 0.001, 0.002, 0.003, 0.004]) {
      calls.length = 0
      const last = Number((baseHigh + step).toFixed(4))
      engine.setBars(withLiveLast(bars, last), TICK)
      engine.setLast(last)
      pumpFrame()
      frames.push(axisLabels(calls, last))
    }

    expect(frames[0].length).toBeGreaterThan(0)
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]).toEqual(frames[0])
    }
    engine.detach()
  })

  it('关闭 priceWindowKeepRatio 时退回旧行为：同样的扩张会让价格轴逐帧位移', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ barWidthDefault: 80, priceWindowKeepRatio: 0 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(8)
    const baseHigh = bars[bars.length - 1].high

    calls.length = 0
    engine.setBars(withLiveLast(bars, baseHigh), TICK)
    engine.setLast(baseHigh)
    pumpFrame()
    const before = axisLabels(calls, baseHigh)

    calls.length = 0
    const drifted = Number((baseHigh + 0.004).toFixed(4))
    engine.setBars(withLiveLast(bars, drifted), TICK)
    engine.setLast(drifted)
    pumpFrame()
    const after = axisLabels(calls, drifted)

    expect(before.length).toBeGreaterThan(0)
    expect(after).not.toEqual(before)
    engine.detach()
  })

  it('现价冲破旧窗口时重新定标（稳定化不是把价格轴钉死）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ barWidthDefault: 80 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(8)
    const baseHigh = bars[bars.length - 1].high

    calls.length = 0
    engine.setBars(withLiveLast(bars, baseHigh), TICK)
    engine.setLast(baseHigh)
    pumpFrame()
    const before = axisLabels(calls, baseHigh)

    calls.length = 0
    // 远超 4% padding 的头寸 → 必须重新定标，否则现价会画到画布外
    const broke = baseHigh + 1
    engine.setBars(withLiveLast(bars, broke), TICK)
    engine.setLast(broke)
    pumpFrame()
    const after = axisLabels(calls, broke)

    expect(after.length).toBeGreaterThan(0)
    expect(after).not.toEqual(before)
    engine.detach()
  })

  it('多帧扩张下簇内文字数量不塌缩（LOD 不逐帧掉档）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ barWidthDefault: 80 })
    engine.attach(canvas as unknown as HTMLCanvasElement)
    const bars = makeBars(8)
    const baseHigh = bars[bars.length - 1].high

    const counts: number[] = []
    for (const step of [0, 0.001, 0.002, 0.003, 0.004]) {
      calls.length = 0
      const last = Number((baseHigh + step).toFixed(4))
      engine.setBars(withLiveLast(bars, last), TICK)
      engine.setLast(last)
      pumpFrame()
      counts.push(textCount(calls))
    }
    expect(counts[0]).toBeGreaterThan(0)
    for (const c of counts) expect(c).toBe(counts[0])
    engine.detach()
  })
})

describe('自动档格高（footprintPriceGrouping = 0）', () => {
  // 回归锁：自动档的目标格高必须跟字号 + lodHysteresisPx 走，而不是写死 footprintMinCellPx。
  // 修之前自动档按「格高 ≥ 12」选合并倍数，且在选完之后 hi/lo 还各扩半格/整格没补偿回去，
  // 于是实际 cellH = X·plotH/(plotH+X)（X = grouping × rawCellH0）落在 [12, ~14.4) 的价格跨度上
  // 永远进不了 labels 档 —— 簇内一个数字都不画，只剩色块。
  it('大价格跨度 + 自动档时簇内仍有数字（不塌成纯色块）', () => {
    const { canvas, calls } = makeCanvas(900, 500)
    const engine = new OrderflowChartEngine({ barWidthDefault: 84, footprintPriceGrouping: 0 })
    engine.attach(canvas as unknown as HTMLCanvasElement)

    // 跨度远大于 makeBars 的 0.18：base 从 100 走到 130，逼出较大的 grouping
    const bars: FootprintBar[] = []
    for (let i = 0; i < 8; i++) {
      const base = 100 + i * 4
      const levels = [0, 1, 2, 3, 4].map((k) => ({
        price: Number((base + k * TICK).toFixed(4)),
        bidVolume: 10 + k,
        askVolume: 12 + k,
      }))
      bars.push({
        time: T0 + i * 60,
        open: levels[1].price,
        high: levels[4].price,
        low: levels[0].price,
        close: levels[3].price,
        levels,
        totalVolume: levels.reduce((s, l) => s + l.bidVolume + l.askVolume, 0),
        delta: levels.reduce((s, l) => s + l.askVolume - l.bidVolume, 0),
        bidVolume: levels.reduce((s, l) => s + l.bidVolume, 0),
        askVolume: levels.reduce((s, l) => s + l.askVolume, 0),
        pocPrice: levels[2].price,
        pocVolume: levels[2].bidVolume + levels[2].askVolume,
      })
    }

    calls.length = 0
    engine.setBars(bars, TICK)
    engine.setLast(bars[bars.length - 1].close)
    pumpFrame()

    // 只数「非价格串」的文本还不够：blocks 档下每根 bar 仍会画一行脚注（V:/D:），
    // 光看条数分不出档位。真正的判据是这些文本落在多少个不同的 y 行上 ——
    // labels 档每个价格档一行数字，blocks 档全部挤在脚注那一行。
    // 实测（900×500 画布，上面这组 base 100→128 的 bar）：
    //   修后 total=47 nonPrice=40 distinctY=25；修前 total=15 nonPrice=8 distinctY=1。
    const clusterTexts = calls.filter(
      (c) => c.fn === 'fillText' && !/^\d+\.\d+$/.test(String(c.args[0])),
    )
    const distinctRows = new Set(clusterTexts.map((c) => Number(c.args[2]).toFixed(1))).size
    expect(distinctRows).toBeGreaterThanOrEqual(5)
    engine.detach()
  })
})

describe('lodOf 迟滞', () => {
  it('无 prev 时与旧签名逐字同行为', () => {
    expect(lodOf(20, 23, 11, 64, 24)).toBe('candles')
    expect(lodOf(40, 23, 11, 64, 24)).toBe('blocks')
    expect(lodOf(80, 12, 11, 64, 24)).toBe('blocks')
    expect(lodOf(80, 13, 11, 64, 24)).toBe('labels')
  })

  it('已在 labels 时，行高跌破阈值但仍在迟滞带内不掉档', () => {
    // 阈值 fontPx+2 = 13；迟滞 6 → labels 状态下要跌到 7 以下才降级
    expect(lodOf(80, 12, 11, 64, 24, 'labels', 6)).toBe('labels')
    expect(lodOf(80, 8, 11, 64, 24, 'labels', 6)).toBe('labels')
    expect(lodOf(80, 6, 11, 64, 24, 'labels', 6)).toBe('blocks')
  })

  it('已在 blocks 时，行高刚过阈值也不立刻升档（避免来回跳）', () => {
    expect(lodOf(80, 13, 11, 64, 24, 'blocks', 6)).toBe('blocks')
    expect(lodOf(80, 18, 11, 64, 24, 'blocks', 6)).toBe('blocks')
    expect(lodOf(80, 20, 11, 64, 24, 'blocks', 6)).toBe('labels')
  })

  it('barW 在 labels/blocks 阈值附近抖动时档位不翻转', () => {
    expect(lodOf(62, 30, 11, 64, 24, 'labels', 6)).toBe('labels')
    expect(lodOf(66, 30, 11, 64, 24, 'blocks', 6)).toBe('blocks')
  })

  it('barW 在 blocks/candles 阈值附近抖动时档位不翻转', () => {
    expect(lodOf(22, 30, 11, 64, 24, 'blocks', 6)).toBe('blocks')
    expect(lodOf(26, 30, 11, 64, 24, 'candles', 6)).toBe('candles')
  })
})
