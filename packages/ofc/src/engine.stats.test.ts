// engine.stats.test.ts —— 底部统计行（CERE-345）在引擎里的接线：出厂关 / 开启后画标题 + 行标签 + 单元格、
// 点标题折叠（折叠后不画行）、拖分隔手柄改高 + 双击复位、setOptions 改行集合回到自然高度、
// 统计面板悬停 tooltip、trades/time 缺省 "—"、stats 在 delta 面板之上不改变 delta 面板位置。
// 记录型 Canvas2D 替身，断言"画了什么"（同 engine.footprint.test.ts 范式）。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { STAT_ROW_KEYS } from './render/statistic-row'
import type { FootprintBar } from './types'

type Call = { fn: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; textAlign?: string; font?: string }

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
    fillText: (...args: unknown[]) => calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, textAlign: ctx.textAlign, font: ctx.font }),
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

function bar(time: number, levels: Array<[price: number, bid: number, ask: number]>): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]!
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: prices[0]!,
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1]!,
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 三根 bar：Δ +4 / −16 / +2，量 50 / 34 / 34（与 statistic-row.test.ts 同一组） */
const threeBars = () => [
  bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]]),
  bar(T0 + 60, [[100.03, 5, 5], [100.02, 20, 4]]),
  bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]]),
]

/** 900×500、barW 80、coin 单位：plotW 836，三根 bar 的 x = 596 / 676 / 756 */
function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas()
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, volumeUnit: 'coin', ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

function draw(engine: OrderflowChartEngine, bars = threeBars()) {
  engine.setBars(bars, TICK)
  engine.setLast(100.02)
  pumpFrame()
}

const texts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText')
const labelOf = (calls: Call[]) => texts(calls).map((c) => String(c.args[0]))
/** 右轴列的行标签（x = plotW + 6 = 842，9px 等宽；价格轴刻度同 x 但 10px ui-monospace，排除） */
const rowLabels = (calls: Call[]) =>
  texts(calls)
    .filter((c) => c.args[1] === 842 && c.font === '9px "JetBrains Mono", ui-monospace, monospace')
    .map((c) => String(c.args[0]))
const ev = (listeners: Map<string, EventListener>, type: string, x: number, y: number) =>
  listeners.get(type)!({ pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, preventDefault: () => {} } as unknown as Event)

/** 默认三行的面板：avail 480 − 74 − 4 → 主图 402；手柄 402..406，面板 top 406 */
const STATS_TOP = 406

describe('底部统计行（CERE-345）', () => {
  it('引擎出厂关：不画 STATISTIC；showStatsPane 开后画标题 + 三行标签 + 每列白字，面板自然高度 74', () => {
    const off = mount()
    draw(off.engine)
    expect(labelOf(off.calls).some((s) => s.includes('STATISTIC'))).toBe(false)
    off.engine.detach()

    const { engine, calls } = mount({ showStatsPane: true })
    draw(engine)
    expect(engine.paneLayout.stats).toBe(74)
    expect(engine.statsPaneCollapsed).toBe(false)
    const title = texts(calls).find((c) => c.args[0] === '▾ STATISTIC')!
    expect(title.args.slice(1)).toEqual([8, STATS_TOP + 5])
    expect(rowLabels(calls)).toEqual(['Volume', 'Delta', 'Delta %'])
    const cells = texts(calls).filter((c) => c.font === '10px "JetBrains Mono", ui-monospace, monospace' && c.textAlign === 'center' && c.fillStyle === '#f2f2f2')
    const cellText = cells.map((c) => c.args[0])
    expect(cellText).toEqual(['50.00', '34.00', '34.00', '+4.00', '-16.00', '+2.00', '+8.0%', '-47.1%', '+5.9%'])
    // 列 x 与主图 bar 对齐：第 2 根 bar 中心 676 + 40
    expect(cells.find((c) => c.args[0] === '-16.00')!.args.slice(1)).toEqual([716, STATS_TOP + 20 + 18 + 9])
    engine.detach()
  })

  it('单元格底色随归一值：Δ −16 用卖色 alpha 0.62，Δ +4 用买色更淡；Volume 行中性单色', () => {
    const { engine, calls } = mount({ showStatsPane: true })
    draw(engine)
    const cellFills = calls.filter((c) => c.fn === 'fillRect' && c.args[3] === 16 && (c.args[1] as number) >= STATS_TOP)
    expect(cellFills).toHaveLength(9)
    const at = (x: number, row: number) => cellFills.find((c) => c.args[0] === x && c.args[1] === STATS_TOP + 20 + row * 18 + 1)!.fillStyle!
    expect(at(676, 1)).toBe('rgba(242, 54, 69, 0.62)')
    expect(at(596, 1)).toBe('rgba(15, 191, 159, 0.215)')
    expect(at(596, 0)).toBe('rgba(138, 147, 166, 0.62)')
    expect(at(676, 0).startsWith('rgba(138, 147, 166')).toBe(true)
    engine.detach()
  })

  it('点标题折叠：只留 20px 标题（▸），不画行；再点展开', () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true })
    draw(engine)
    calls.length = 0
    ev(listeners, 'pointerdown', 100, STATS_TOP + 10)
    ev(listeners, 'pointerup', 100, STATS_TOP + 10)
    expect(engine.statsPaneCollapsed).toBe(true)
    expect(engine.viewOffset).toBe(0) // 没有进入平移
    pumpFrame()
    // 折叠后面板 20px：手柄 456..460，标题在 460 + 5
    expect(texts(calls).find((c) => c.args[0] === '▸ STATISTIC')!.args.slice(1)).toEqual([8, 465])
    expect(rowLabels(calls)).toEqual([])
    expect(labelOf(calls)).not.toContain('-16.00')
    // 折叠只改布局高度，不动记忆中的展开高度
    expect(engine.paneLayout.stats).toBe(74)
    calls.length = 0
    ev(listeners, 'pointerdown', 100, 465)
    ev(listeners, 'pointerup', 100, 465)
    expect(engine.statsPaneCollapsed).toBe(false)
    pumpFrame()
    expect(rowLabels(calls)).toEqual(['Volume', 'Delta', 'Delta %'])
    // API 与点标题等价
    engine.setStatsPaneCollapsed(true)
    expect(engine.statsPaneCollapsed).toBe(true)
    engine.detach()
  })

  it('拖分隔手柄改高（行随之拉高，上限 28px/行），双击手柄复位到自然高度', () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true })
    draw(engine)
    const dividerY = 402 + 2
    ev(listeners, 'pointerdown', 300, dividerY)
    ev(listeners, 'pointermove', 300, dividerY - 40)
    ev(listeners, 'pointerup', 300, dividerY - 40)
    expect(engine.paneLayout.stats).toBe(114)
    expect(engine.viewOffset).toBe(0)
    calls.length = 0
    pumpFrame()
    // 主图 480 − 114 − 4 = 362；手柄 362..366；面板 top 366；(114 − 20) / 3 = 31.3 → 钳到 28 → 首行标签 y = 366 + 20 + 14
    expect(rowLabels(calls)).toEqual(['Volume', 'Delta', 'Delta %'])
    expect(texts(calls).find((c) => c.args[0] === 'Volume')!.args[2]).toBe(366 + 20 + 14)
    listeners.get('dblclick')!({ clientX: 300, clientY: 480 - 118 + 2 } as unknown as Event)
    expect(engine.paneLayout.stats).toBe(74)
    engine.detach()
  })

  it('setOptions：行集合变了回到新的自然高度；未知键忽略；空集合只留标题', () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true })
    draw(engine)
    const dividerY = 402 + 2
    ev(listeners, 'pointerdown', 300, dividerY)
    ev(listeners, 'pointermove', 300, dividerY - 40)
    ev(listeners, 'pointerup', 300, dividerY - 40)
    expect(engine.paneLayout.stats).toBe(114)
    engine.setOptions({ statsRows: ['bid', 'bogus', 'ask', 'vwap', 'bid'] })
    expect(engine.paneLayout.stats).toBe(74)
    calls.length = 0
    pumpFrame()
    expect(rowLabels(calls)).toEqual(['Bid', 'Ask', 'VWAP'])
    const cellText = texts(calls)
      .filter((c) => c.font === '10px "JetBrains Mono", ui-monospace, monospace' && c.textAlign === 'center' && c.fillStyle === '#f2f2f2')
      .map((c) => String(c.args[0]))
    expect(cellText.slice(0, 6)).toEqual(['23.00', '25.00', '16.00', '27.00', '9.00', '18.00'])
    // VWAP 100.01 / 100.023 / 100.039（小数位随 deriveTick 推导的 tick）
    expect(cellText.slice(6).map((s) => Number(s).toFixed(2))).toEqual(['100.01', '100.02', '100.04'])
    // 相同集合不重置高度
    engine.setOptions({ statsRows: ['bid', 'ask', 'vwap'] })
    expect(engine.paneLayout.stats).toBe(74)
    engine.setOptions({ statsRows: [...STAT_ROW_KEYS] })
    expect(engine.paneLayout.stats).toBe(236)
    calls.length = 0
    pumpFrame()
    expect(rowLabels(calls)).toHaveLength(12)
    expect(labelOf(calls).filter((s) => s === '—').length).toBe(6) // trades / time 两行 × 三列缺省
    engine.setOptions({ statsRows: [] })
    expect(engine.paneLayout.stats).toBe(20)
    calls.length = 0
    pumpFrame()
    expect(rowLabels(calls)).toEqual([])
    expect(labelOf(calls)).toContain('▾ STATISTIC')
    engine.setOptions({ showStatsPane: false })
    calls.length = 0
    pumpFrame()
    expect(labelOf(calls).some((s) => s.includes('STATISTIC'))).toBe(false)
    engine.detach()
  })

  it('统计面板悬停：列框 + tooltip「Bar #n · HH:MM」+ 指标两项一行', () => {
    const { engine, calls, listeners } = mount({ showStatsPane: true })
    draw(engine)
    calls.length = 0
    ev(listeners, 'pointermove', 700, STATS_TOP + 40)
    pumpFrame()
    const lines = labelOf(calls)
    expect(lines.some((l) => /^Bar #1 · \d\d:\d\d$/.test(l))).toBe(true)
    expect(lines).toContain('Volume 34.00 · Delta -16.00')
    expect(lines).toContain('Delta % -47.1% · Session Δ -12.00')
    expect(calls.some((c) => c.fn === 'strokeRect' && c.args[0] === 676.5)).toBe(true)
    engine.detach()
  })

  it('stats 在 delta 面板之上：delta 面板位置与只开 delta 时相同（DELTA 标签 y = 365）', () => {
    const only = mount({ showDeltaPane: true })
    draw(only.engine)
    const yOnly = texts(only.calls).find((c) => c.args[0] === 'DELTA')!.args[2]
    only.engine.detach()
    const both = mount({ showDeltaPane: true, showStatsPane: true })
    draw(both.engine)
    expect(texts(both.calls).find((c) => c.args[0] === 'DELTA')!.args[2]).toBe(yOnly)
    // Delta strip 默认 72px（CERE-333）：DELTA 标签 y = 480 − 72 + 5 = 413（旧 120px 面板时为 365）
    expect(yOnly).toBe(413)
    expect(texts(both.calls).find((c) => c.args[0] === '▾ STATISTIC')!.args[2]).toBe(480 - 74 - 72 - 8 + 4 + 5)
    both.engine.detach()
  })
})
