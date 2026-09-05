// engine.golden.test.ts —— 绘制调用流水的"黄金快照"回归（CERE-327 prefactor 的零视觉变化证据）。
//
// 用记录型 Canvas2D 替身把 draw() 的每一次 fillRect/strokeRect/fillText/stroke/... 连同调用时刻的
// fillStyle/strokeStyle/lineWidth/font/textAlign/textBaseline/globalAlpha 全部录下来，按场景做 vitest 快照。
// 重构（把足迹布局 / 子面板 / 各图层抽成模块）前生成快照，重构后必须逐条相等——这比像素 diff 更严格：
// 任何顺序、坐标、颜色、字号的改动都会让快照失败。
//
// 场景覆盖：advanced/basic × bidAsk/delta/volume、LOD 三档、Naked POC、VRVP 侧栏、子面板（delta+cvd）+ 面板悬停、
// 热图 2D 回退 + 挂单墙 + 大单气泡 + VWAP/现价、主图悬停 tooltip。
// 更新快照（只在有意改变视觉时）：`npx vitest run src/engine.golden.test.ts -u`

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { STAT_ROW_KEYS } from './render/statistic-row'
import type { FootprintBar, OrderBook } from './types'

type Call = Record<string, unknown>

function makeRecorder() {
  const calls: Call[] = []
  const state = { fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0, globalAlpha: 1 }
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args: args.map((a) => (typeof a === 'number' ? Math.round(a * 1000) / 1000 : a)), ...state })
    }
  const ctx = {
    ...state,
    setTransform: rec('setTransform'),
    clearRect: rec('clearRect'),
    drawImage: (...args: unknown[]) => calls.push({ fn: 'drawImage', args: args.slice(1), ...state }),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: rec('stroke'),
    fill: rec('fill'),
    arc: rec('arc'),
    closePath: rec('closePath'),
    setLineDash: rec('setLineDash'),
    measureText: (t: string) => ({ width: String(t).length * 6 }),
  }
  // 状态属性写入时同步到 state（rec 读的是 state）
  for (const k of Object.keys(state) as Array<keyof typeof state>) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => {
        ;(state as Record<string, unknown>)[k] = v
      },
    })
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
const offscreen: Call[][] = []

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  offscreen.length = 0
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
    createElement: (tag: string) => {
      if (tag !== 'canvas') return null
      const { ctx, calls } = makeRecorder()
      offscreen.push(calls)
      return { width: 300, height: 150, getContext: () => ctx, setAttribute: () => {}, style: {} }
    },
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

/** 四根有起伏的 bar：POC 位置、涨跌、delta 符号各不相同 */
function scenarioBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]], [100.02, 100.0]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4], [100.01, 3, 3]], [100.01, 100.04]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]], [100.05, 100.03]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9], [100.0, 0, 4]], [100.03, 100.0]),
  ]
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

function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0], size: [number, number] = [900, 500]) {
  const made = makeCanvas(size[0], size[1])
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

describe('draw() 调用流水黄金快照', () => {
  const cases: Array<[string, ConstructorParameters<typeof OrderflowChartEngine>[0]]> = [
    ['advanced bidAsk（默认）', {}],
    ['basic bidAsk', { cellShape: 'basic' }],
    ['advanced delta', { clusterKind: 'delta' }],
    ['basic delta classic 色板 intensity 125', { clusterKind: 'delta', cellShape: 'basic', footprintColors: 'classic', colorIntensity: 125 }],
    ['volume mono coin', { clusterKind: 'volume', volumeUnit: 'coin' }],
    ['volume delta-tinted sapphire', { clusterKind: 'volume', volumeColoring: 'deltaTinted', footprintColors: 'sapphire' }],
    ['LOD blocks（barW 40）', { barWidthDefault: 40 }],
    ['LOD candles（barW 20）', { barWidthDefault: 20 }],
    ['naked POC on', { showNakedPoc: true }],
    ['footer off, font xl', { showFooter: false, fontSizeKey: 'xl' }],
    ['VRPOC 侧栏 on', { showVolumeProfile: true }],
    ['子面板 delta+cvd', { showDeltaPane: true, showCvdPane: true }],
    // CERE-329：ATAS 四种簇
    ['deltaCentered advanced', { clusterKind: 'deltaCentered' }],
    ['deltaCentered basic', { clusterKind: 'deltaCentered', cellShape: 'basic' }],
    ['table（barW 160 才放得下四列）', { clusterKind: 'table', barWidthDefault: 160, chipMaxWidth: 150 }],
    ['table 窄 bar 只留底色', { clusterKind: 'table' }],
    // CERE-345 底部统计行（引擎出厂关；宿主默认开）：默认三行 / 行选择 / 与 delta+cvd 子面板并存 / 显式关 = 出厂默认
    ['stats 默认三行 Volume/Delta/Delta%', { showStatsPane: true }],
    ['stats 行选择 bid/ask/vwap', { showStatsPane: true, statsRows: ['bid', 'ask', 'vwap'] }],
    ['stats + 子面板 delta+cvd', { showStatsPane: true, showDeltaPane: true, showCvdPane: true }],
    ['stats off（引擎出厂默认）', { showStatsPane: false }],
  ]
  for (const [name, opts] of cases) {
    it(name, () => {
      const { engine, calls } = mount(opts)
      engine.setBars(scenarioBars(), TICK)
      engine.setLast(100.025)
      engine.setVwap(100.02)
      pumpFrame()
      expect(calls).toMatchSnapshot()
      engine.detach()
    })
  }

  /** CERE-329：trades / time 需要档位带 trades / dwellMs；第 4 根 bar 故意不带（显示 —） */
  function scenarioBarsWithTrades(): FootprintBar[] {
    return scenarioBars().map((b, i) =>
      i === 3 ? b : { ...b, levels: b.levels.map((l, j) => ({ ...l, trades: 1 + i + j * 3, dwellMs: 400 * (1 + j) + 250 * i })) },
    )
  }
  for (const [name, opts] of [
    ['trades（mono）', { clusterKind: 'trades' }],
    ['time（delta-tinted）', { clusterKind: 'time', volumeColoring: 'deltaTinted' }],
    // CERE-345：全部十二行（Trades / Time 第 4 根 bar 无数据 → —）
    ['stats 全部十二行（含 trades/time）', { showStatsPane: true, statsRows: [...STAT_ROW_KEYS] }],
  ] as Array<[string, ConstructorParameters<typeof OrderflowChartEngine>[0]]>) {
    it(name, () => {
      const { engine, calls } = mount(opts)
      engine.setBars(scenarioBarsWithTrades(), TICK)
      engine.setLast(100.025)
      engine.setVwap(100.02)
      pumpFrame()
      expect(calls).toMatchSnapshot()
      engine.detach()
    })
  }

  it('热图 2D 回退 + 挂单墙 + 大单气泡', () => {
    const { engine, calls } = mount()
    const bars = scenarioBars()
    engine.setBars(bars, TICK)
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    engine.pushWalls([[bars[2].time, 100.04, 900]])
    engine.pushPrints(
      [
        { price: bars[3].levels[1].price, size: 900, side: 'buy' },
        { price: bars[3].levels[2].price, size: 700, side: 'sell' },
      ],
      bars[3].time,
    )
    engine.setLast(100.025)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    expect(offscreen.map((c) => c.length)).toMatchSnapshot()
    engine.detach()
  })

  it('主图悬停 POC 行 tooltip + 十字光标', () => {
    const { engine, calls, listeners } = mount({ showNakedPoc: true })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.025)
    pumpFrame()
    calls.length = 0
    // 最后一根 bar 的 POC 行（100.02）中心：x = 836 − 40，y 由第一帧的金框 strokeRect 取
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 796, clientY: 200 } as unknown as Event)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })

  it('子面板悬停（delta 面板）', () => {
    const { engine, calls, listeners } = mount({ showDeltaPane: true, showCvdPane: true })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.025)
    pumpFrame()
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 700, clientY: 300 } as unknown as Event)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })

  it('空数据', () => {
    const { engine, calls } = mount()
    engine.setLast(100)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })

  // CERE-345 底部统计行的交互态：点标题折叠 / 面板悬停 tooltip（900×500：手柄 402..406，面板 top 406）
  it('stats 折叠（点标题）', () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.025)
    pumpFrame()
    calls.length = 0
    const ev = (type: string, y: number) =>
      listeners.get(type)!({ pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: y, preventDefault: () => {} } as unknown as Event)
    ev('pointerdown', 416)
    ev('pointerup', 416)
    pumpFrame()
    expect(engine.statsPaneCollapsed).toBe(true)
    expect(calls).toMatchSnapshot()
    engine.detach()
  })

  it('stats 面板悬停 tooltip', () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.025)
    pumpFrame()
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 700, clientY: 450 } as unknown as Event)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })
})
