// engine.signals.test.ts —— 六种信号标签 + ATAS Cluster Search 在引擎里的接线（CERE-337，signal-markers.md v2 §2 / §5）。
//
// 断言"画了什么"（记录型 Canvas2D 替身）：每种标签文字出现且 x 落在触发 bar 的列内；六种开关关闭后不画标签但 bar tooltip 的
// SIGNALS 区照列；Cluster Search 独立于 showSignals 总开关，命中档 fill / border / text 三种高亮 + SIGNALS 区 `CS#n`；
// blocks LOD 不画标签；setOptions 校验。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { CLUSTER_SEARCH_FILL_ALPHA } from './render/cluster-search'
import { SIGNAL_LABEL_FONT } from './render/signal-labels'
import { withAlpha } from './paint'
import type { FootprintBar } from './types'

type Call = { fn: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; font?: string; textAlign?: string; lineWidth?: number }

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
    strokeRect: (...args: unknown[]) => calls.push({ fn: 'strokeRect', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, textAlign: ctx.textAlign, font: ctx.font }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    fill: (...args: unknown[]) => calls.push({ fn: 'fill', args, fillStyle: ctx.fillStyle }),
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

function bar(time: number, levels: Array<[number, number, number]>, oc: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return { time, open: oc[0], high: Math.max(...prices), low: Math.min(...prices), close: oc[1], levels: lv, totalVolume: bidVolume + askVolume, delta: askVolume - bidVolume, bidVolume, askVolume, pocPrice: poc.price, pocVolume: poc.bidVolume + poc.askVolume }
}

/**
 * 五根 bar 触发六种信号各 ≥ 1 次（阈值窗口缩到 2–3 根）：
 *   #1 买堆叠 100.05..100.02（IMB）+ 最高档只有 ask（UA@high）
 *   #2 高端主动买 89% 且收阴（ABS↓）+ 巨量长上影收阴（EXH↓）
 *   #3 2 根内新高且 delta −75（DIV↓）+ POC 120 ≥ 近 3 根 POC 均值 × 2（HVN）
 *   #4 巨量长下影收阳（EXH↑）；最低档只有 ask 但它是进行中 bar → 不出 UA
 */
export function signalScenarioBars(): FootprintBar[] {
  return [
    bar(T0, [[100.03, 5, 5], [100.02, 30, 30], [100.01, 10, 10], [100.0, 5, 5]], [100.0, 100.02]),
    bar(T0 + 60, [[100.05, 0, 3], [100.04, 1, 30], [100.03, 1, 30], [100.02, 1, 30], [100.01, 5, 5], [100.0, 4, 4]], [100.0, 100.05]),
    bar(T0 + 120, [[100.08, 20, 50], [100.07, 22, 50], [100.06, 18, 40], [100.05, 5, 5], [100.04, 5, 5], [100.03, 6, 4], [100.02, 5, 3]], [100.03, 100.02]),
    bar(T0 + 180, [[100.1, 40, 5], [100.09, 70, 50], [100.08, 30, 10], [100.07, 5, 5]], [100.09, 100.07]),
    bar(T0 + 240, [[100.09, 5, 5], [100.08, 5, 6], [100.07, 60, 80], [100.06, 50, 60], [100.05, 0, 80]], [100.08, 100.09]),
  ]
}
export const SIGNAL_SCENARIO_OPTS = { showSignals: true, divLookback: 2, exhVolWindow: 3, exhVolRatio: 1.5, hvnWindow: 3 } as const
/** text 规则用橙色：与色板买色（失衡数字 / footer D: 也会用）区分开，断言才不会误抓 */
export const CLUSTER_SEARCH_SCENARIO_RULES = [
  { volumeGte: 100, color: '#E4B33D', style: 'fill' },
  { deltaLte: -30, color: '#3B7DD8', style: 'border' },
  { askBidRatioGte: 5, color: '#FF9800', style: 'text' },
] as const

function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas()
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  engine.setBars(signalScenarioBars(), TICK)
  engine.setLast(100.06)
  pumpFrame()
  return { engine, ...made }
}

/** 900×500、axisW 64 → plotW 836；barW 80、5 根 → bar i 的列 [836 − (5 − i) × 80, +80) */
const barX = (i: number) => 836 - (5 - i) * 80
const labelTexts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText' && c.font === SIGNAL_LABEL_FONT).map((c) => ({ s: c.args[0] as string, x: c.args[1] as number, y: c.args[2] as number, color: c.fillStyle }))
const hover = (listeners: Map<string, EventListener>, x: number, y: number) => listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y } as unknown as Event)
/** deriveTick 从 IEEE 价差推出 0.00999… 时价格会带 3 位小数（既有行为）——断言只看到 2 位 */
const norm = (s: string) => s.replace(/(\d+\.\d{2})0\b/g, '$1')
const tooltipRows = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText' && c.font === '10px ui-monospace, monospace').map((c) => norm(String(c.args[0])))

describe('六种信号标签（showSignals + 六开关）', () => {
  it('每种标签文字出现，x 落在触发 bar 的列内（侧标签贴 chip 外缘、可溢出 ≤ 16px；bar 顶 / 底居中）', () => {
    const { engine, calls } = mount(SIGNAL_SCENARIO_OPTS)
    const labels = labelTexts(calls)
    const inBar = (i: number, x: number) => x >= barX(i) - 16 && x < barX(i) + 80 + 16
    const find = (s: string) => labels.filter((l) => l.s === s)
    expect(find('IMB')).toHaveLength(1)
    expect(inBar(1, find('IMB')[0].x)).toBe(true)
    expect(find('UA')).toHaveLength(1)
    expect(inBar(1, find('UA')[0].x)).toBe(true)
    expect(find('ABS')).toHaveLength(1)
    expect(inBar(2, find('ABS')[0].x)).toBe(true)
    expect(find('EXH')).toHaveLength(2)
    expect(find('EXH')[0].x).toBe(barX(2) + 40) // 看跌 EXH 居中于 #2
    expect(find('EXH')[1].x).toBe(barX(4) + 40) // 看涨 EXH 居中于 #4
    expect(find('DIV')).toHaveLength(1)
    expect(find('DIV')[0].x).toBe(barX(3) + 40)
    expect(find('HVN')).toHaveLength(1)
    expect(inBar(3, find('HVN')[0].x)).toBe(true)
    // 看跌 EXH 在 bar 顶（y 小于该 bar 最高 chip）、看涨 EXH / DIV 在 footer 之下（y 大于该 bar 最低 chip）
    const chipTops = calls.filter((c) => c.fn === 'fillRect' && (c.args[0] as number) >= barX(2) && (c.args[0] as number) < barX(3) && (c.args[3] as number) < 30).map((c) => c.args[1] as number)
    expect(find('EXH')[0].y).toBeLessThan(Math.min(...chipTops))
    const footerD = (i: number) => calls.find((c) => c.fn === 'fillText' && String(c.args[0]).startsWith('D:') && (c.args[1] as number) === barX(i) + 40)!.args[2] as number
    expect(find('EXH')[1].y).toBeGreaterThan(footerD(4))
    expect(find('DIV')[0].y).toBeGreaterThan(footerD(3))
    // ABS 描边：卖色 1px 框在 #2 最高档 chip 外
    const absOutline = calls.find((c) => c.fn === 'strokeRect' && c.strokeStyle === '#F23645' && (c.args[2] as number) === 61)
    expect(absOutline).toBeDefined()
    engine.detach()
  })

  it('六开关全关：不画任何标签，但 tooltip SIGNALS 区照列（#2 = ABS↓ + EXH↓）；单开 HVN 只画 HVN', () => {
    const { engine, calls, listeners } = mount({ ...SIGNAL_SCENARIO_OPTS, signalMarkers: { abs: false, imb: false, div: false, exh: false, ua: false, hvn: false } })
    expect(labelTexts(calls)).toEqual([])
    calls.length = 0
    hover(listeners, barX(2) + 40, 200)
    pumpFrame()
    const rows = tooltipRows(calls)
    expect(rows).toContain('SIGNALS')
    expect(rows).toContain('▼ ABS Absorption @ high (89% ask)  100.08')
    expect(rows).toContain('▼ EXH Exhaustion 2.2× vol, upper wick 83%  100.08')
    expect(labelTexts(calls)).toEqual([])
    engine.setOptions({ signalMarkers: { hvn: true } })
    pumpFrame()
    expect(labelTexts(calls).map((l) => l.s)).toEqual(['HVN'])
    engine.detach()
  })

  it('showSignals 总开关关（出厂默认）：不检测、不画、tooltip 无 SIGNALS；blocks LOD（barW 40）不画标签', () => {
    const { engine, calls, listeners } = mount()
    expect(labelTexts(calls)).toEqual([])
    calls.length = 0
    hover(listeners, barX(2) + 40, 200)
    pumpFrame()
    expect(tooltipRows(calls)).not.toContain('SIGNALS')
    engine.detach()
    const blocks = mount({ ...SIGNAL_SCENARIO_OPTS, barWidthDefault: 40 })
    expect(labelTexts(blocks.calls)).toEqual([])
    blocks.engine.detach()
  })

  it('tooltip 只列本 bar 的信号：#1 = IMB + UA，#4 = EXH↑（进行中 bar 不出 UA）', () => {
    const { engine, calls, listeners } = mount(SIGNAL_SCENARIO_OPTS)
    calls.length = 0
    hover(listeners, barX(1) + 40, 200)
    pumpFrame()
    let rows = tooltipRows(calls)
    expect(rows.slice(rows.indexOf('SIGNALS'))).toEqual(['SIGNALS', '▲ IMB Imbalance Stack ×4 (max 30.0:1)  100.05', '• UA Unfinished Auction @ high (ask only)  100.05'])
    calls.length = 0
    hover(listeners, barX(4) + 40, 200)
    pumpFrame()
    rows = tooltipRows(calls)
    expect(rows.slice(rows.indexOf('SIGNALS'))).toEqual(['SIGNALS', '▲ EXH Exhaustion 1.9× vol, lower wick 75%  100.05'])
    engine.detach()
  })
})

describe('ATAS Cluster Search（独立于 showSignals）', () => {
  it('fill = 命中档整格规则色 alpha 0.35；border = 1.5px 规则色边；text = 该档数字着规则色；命中进 SIGNALS 区 CS#n', () => {
    const { engine, calls, listeners } = mount({ clusterSearchRules: [...CLUSTER_SEARCH_SCENARIO_RULES] })
    // fill：#3 的 100.09（120）与 #4 的 100.07（140）/ 100.06（110）
    const fills = calls.filter((c) => c.fn === 'fillRect' && c.fillStyle === withAlpha('#E4B33D', CLUSTER_SEARCH_FILL_ALPHA))
    expect(fills).toHaveLength(3)
    expect(fills.map((c) => c.args[0])).toEqual([barX(3) + 10, barX(4) + 10, barX(4) + 10])
    expect(fills.every((c) => c.args[2] === 60)).toBe(true)
    // border：#3 的 100.10（Δ −35）
    const borders = calls.filter((c) => c.fn === 'strokeRect' && c.strokeStyle === '#3B7DD8')
    expect(borders).toHaveLength(1)
    expect(borders[0]).toMatchObject({ lineWidth: 1.5, args: [barX(3) + 10, expect.any(Number), 60, expect.any(Number)] })
    // text：#1 的 100.05 / 100.04 / 100.03 / 100.02 与 #4 的 100.05 → 该行 bid / ask 数字都着色（#1 三行各 2 个 + 顶档 1 个 + #4 底档 1 个 = 8）
    const tinted = calls.filter((c) => c.fn === 'fillText' && c.fillStyle === '#FF9800' && c.font !== SIGNAL_LABEL_FONT)
    expect(tinted).toHaveLength(8)
    expect(tinted.every((c) => ((c.args[1] as number) >= barX(1) && (c.args[1] as number) < barX(2)) || (c.args[1] as number) >= barX(4))).toBe(true)
    // 数字色未被改的档仍是白字
    expect(calls.some((c) => c.fn === 'fillText' && c.fillStyle === '#f2f2f2')).toBe(true)
    calls.length = 0
    hover(listeners, barX(3) + 40, 200)
    pumpFrame()
    const rows = tooltipRows(calls)
    expect(rows.slice(rows.indexOf('SIGNALS'))).toEqual(['SIGNALS', '• CS #2 Δ≤-30  100.10', '• CS #1 vol≥100  100.09'])
    engine.detach()
  })

  it('setOptions：规则替换即生效；非法条目丢弃；[] 清空；与 signals 共存时 CS 排在该 bar 六种信号之后', () => {
    const { engine, calls, listeners } = mount(SIGNAL_SCENARIO_OPTS)
    engine.setOptions({ clusterSearchRules: [{ volumeGte: 100, color: '#E4B33D', style: 'fill' }, { color: 'red', style: 'fill', volumeGte: 1 }] })
    calls.length = 0
    pumpFrame()
    expect(calls.filter((c) => c.fn === 'fillRect' && c.fillStyle === withAlpha('#E4B33D', CLUSTER_SEARCH_FILL_ALPHA))).toHaveLength(3)
    calls.length = 0
    hover(listeners, barX(3) + 40, 200)
    pumpFrame()
    const rows = tooltipRows(calls)
    expect(rows.slice(rows.indexOf('SIGNALS'))).toEqual(['SIGNALS', '▼ DIV Delta Divergence new 2-bar high, Δ -75  100.10', '• HVN High Volume Node 2.2× avg POC  100.09', '• CS #1 vol≥100  100.09'])
    engine.setOptions({ clusterSearchRules: [] })
    calls.length = 0
    pumpFrame()
    expect(calls.filter((c) => c.fn === 'fillRect' && c.fillStyle === withAlpha('#E4B33D', CLUSTER_SEARCH_FILL_ALPHA))).toHaveLength(0)
    engine.detach()
  })
})
