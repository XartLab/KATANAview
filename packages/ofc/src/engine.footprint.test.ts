// engine.footprint.test.ts —— Footprint "一根 bar"（PRD v2 footprint-panel.md §1–§5、§7；RENDERING-SPEC §3–§4）的无头回归。
//
// 断言的是"画了什么"（调用流水 + 调用时刻的 fillStyle/strokeStyle/textAlign/font），不做像素快照：
//   §1 影线贯穿、chip 居中且不撑满 bar、bar 之间留白；§2 三模式几何；§3 Basic 等宽 + 强度随量 / Advanced 宽随量 + POC 金框 + 实体外框；
//   §4 LOD 三档；§5 六色板 + Intensity + 字号 + 量单位；§7 footer V/D；§9 Naked POC 附加；快捷键 1/2/3。

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import { FOOTPRINT_PALETTES } from './options'
import type { FootprintBar } from './types'

type Call = {
  fn: string
  args: unknown[]
  fillStyle?: string
  strokeStyle?: string
  textAlign?: string
  font?: string
  lineWidth?: number
}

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
    strokeRect: (...args: unknown[]) =>
      calls.push({ fn: 'strokeRect', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    fillText: (...args: unknown[]) =>
      calls.push({ fn: 'fillText', args, fillStyle: ctx.fillStyle, textAlign: ctx.textAlign, font: ctx.font }),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    stroke: (...args: unknown[]) => calls.push({ fn: 'stroke', args, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
    fill: rec('fill'),
    arc: rec('arc'),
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
  }
  return { canvas, calls, listeners }
}

let pending: FrameRequestCallback | null = null
const windowListeners = new Map<string, EventListener>()

function pumpFrame() {
  const cb = pending
  pending = null
  if (cb) cb(0)
}

beforeEach(() => {
  pending = null
  windowListeners.clear()
  const g = globalThis as Record<string, unknown>
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    pending = cb
    return 1
  }
  g.cancelAnimationFrame = () => {
    pending = null
  }
  g.window = {
    devicePixelRatio: 1,
    addEventListener: (type: string, fn: EventListener) => windowListeners.set(type, fn),
    removeEventListener: (type: string) => windowListeners.delete(type),
  }
})

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.requestAnimationFrame
  delete g.cancelAnimationFrame
  delete g.window
})

const TICK = 0.01
const T0 = 1_700_000_000

function bar(time: number, levels: Array<[price: number, bid: number, ask: number]>, oc?: [number, number]): FootprintBar {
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

/** 单根 bar：三档，POC 在 100.01（总量 30），其余两档总量各 10；open 100.02 → close 100.00（收阴） */
function oneBar(time = T0): FootprintBar {
  return bar(
    time,
    [
      [100.02, 4, 6],
      [100.01, 12, 18],
      [100.0, 7, 3],
    ],
    [100.02, 100.0],
  )
}

const fills = (calls: Call[]) => calls.filter((c) => c.fn === 'fillRect')
const strokes = (calls: Call[]) => calls.filter((c) => c.fn === 'strokeRect')
const texts = (calls: Call[]) => calls.filter((c) => c.fn === 'fillText')
const alphaOf = (style: string | undefined) => Number(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/.exec(style ?? '')?.[1] ?? NaN)
const rgbPrefix = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}
const P = FOOTPRINT_PALETTES
const SELL = rgbPrefix(P.default.sell)
const BUY = rgbPrefix(P.default.buy)
const NEUTRAL = rgbPrefix(P.default.neutral)
const POC = '#E4B33D'
const WHITE = '#f2f2f2'

/** 900×500 画布、bar 宽 80（LOD labels 档），其它图层全关，只剩"一根 bar" */
function mount(opts?: ConstructorParameters<typeof OrderflowChartEngine>[0]) {
  const made = makeCanvas(900, 500)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

function draw(engine: OrderflowChartEngine, bars: FootprintBar[] = [oneBar()]) {
  engine.setBars(bars, TICK)
  engine.setLast(100.01)
  pumpFrame()
}

const isSell = (c: Call) => String(c.fillStyle).startsWith(SELL)
const isBuy = (c: Call) => String(c.fillStyle).startsWith(BUY)
const cellFills = (calls: Call[]) => fills(calls).filter((c) => isSell(c) || isBuy(c) || String(c.fillStyle).startsWith(NEUTRAL))

// bar 宽 80：gap = 20，chipW = min(60, 96) = 60；bar 在右缘：x = 836 − 80 = 756，cx = 796，chipX = 766
const BAR_X = 836 - 80
const CX = BAR_X + 40
const CHIP_W = 60
const CHIP_X = CX - CHIP_W / 2

describe('§1 一根 bar 的解剖（默认 advanced + bidAsk + Default 色板）', () => {
  it('影线贯穿 high..low、画在 chip 之前；chip 居中不撑满 bar；数字白色 11px 等宽', () => {
    const { engine, calls } = mount()
    draw(engine)
    // 影线：stroke 用蜡烛方向色（收阴 → down）alpha 0.9，在任何 chip fillRect 之前
    const wickIdx = calls.findIndex((c) => c.fn === 'stroke' && String(c.strokeStyle).startsWith('rgba(239, 83, 80, 0.9)'))
    const firstCell = calls.findIndex((c) => c.fn === 'fillRect' && (isSell(c) || isBuy(c)))
    expect(wickIdx).toBeGreaterThanOrEqual(0)
    expect(wickIdx).toBeLessThan(firstCell)
    // 每个 chip 都落在 [CHIP_X, CHIP_X + CHIP_W] 内，bar 两侧各留 10px 空白
    for (const c of cellFills(calls)) {
      const x = Number(c.args[0])
      const w = Number(c.args[2])
      expect(x).toBeGreaterThanOrEqual(CHIP_X - 0.01)
      expect(x + w).toBeLessThanOrEqual(CHIP_X + CHIP_W + 0.01)
    }
    // 数字：白色、11px 等宽
    const nums = texts(calls).filter((c) => c.fillStyle === WHITE)
    expect(nums.length).toBeGreaterThan(0)
    for (const n of nums) expect(n.font).toMatch(/^11px "JetBrains Mono"/)
    engine.detach()
  })

  it('advanced bidAsk：spine 在 bar 中心，卖条向左 / 买条向右，宽随本 bar 最大单边量归一', () => {
    const { engine, calls } = mount()
    draw(engine)
    const sells = fills(calls).filter(isSell)
    const buys = fills(calls).filter(isBuy)
    expect(sells).toHaveLength(3)
    expect(buys).toHaveLength(3)
    for (const s of sells) expect(Number(s.args[0]) + Number(s.args[2])).toBeCloseTo(CX, 5)
    for (const b of buys) expect(Number(b.args[0])).toBeCloseTo(CX, 5)
    // 最大单边 = ask 18 → 买条满半宽 30；bid 12 → 卖条 12/18 × 30 = 20；最小 chipMin/2 = 7
    const widths = (arr: Call[]) => arr.map((c) => Number(c.args[2])).sort((a, b) => a - b)
    expect(widths(buys)[2]).toBeCloseTo(30, 5)
    expect(widths(sells)[2]).toBeCloseTo(20, 5)
    expect(widths(buys)[0]).toBeCloseTo(7, 5) // ask 3 → 5px < chipMin/2 → 钳到 7
    // 数字：bid 右对齐在 cx−3、ask 左对齐在 cx+3
    const bidT = texts(calls).find((c) => c.args[0] === '1.2K')
    const askT = texts(calls).find((c) => c.args[0] === '1.8K')
    expect(bidT?.textAlign).toBe('right')
    expect(Number(bidT?.args[1])).toBeCloseTo(CX - 3, 5)
    expect(askT?.textAlign).toBe('left')
    engine.detach()
  })

  it('advanced：POC 行金色 1px 描边；实体范围（open..close 覆盖的行）1px 蜡烛色外框', () => {
    const { engine, calls } = mount()
    draw(engine)
    const poc = strokes(calls).filter((c) => c.strokeStyle === POC)
    expect(poc).toHaveLength(1)
    expect(poc[0].lineWidth).toBe(1)
    // 实体外框：收阴 → down 色 0.9，包住整列 chip（宽 = chipW + 2 − 1）
    const body = strokes(calls).find((c) => String(c.strokeStyle).startsWith('rgba(239, 83, 80, 0.9)'))
    expect(body).toBeDefined()
    expect(Number(body!.args[2])).toBeCloseTo(CHIP_W + 1, 5)
    engine.detach()
  })

  it('footer：bar 最低 chip 下方两行 `V:` / `D:`，USD 名义（qty × price）缩写，D 按符号着色', () => {
    const { engine, calls } = mount()
    draw(engine)
    // V = 10×100.02 + 30×100.01 + 10×100.00 = 5000.5 → "5.0K"；D = (6−4)×100.02 + (18−12)×100.01 + (3−7)×100 = +400.1 → "+400"
    const v = texts(calls).find((c) => c.args[0] === 'V: 5.0K')
    const d = texts(calls).find((c) => c.args[0] === 'D: +400')
    expect(v).toBeDefined()
    expect(d).toBeDefined()
    expect(v!.fillStyle).toBe('#B8BEC8')
    expect(d!.fillStyle).toBe(P.default.buy)
    expect(v!.font).toMatch(/^10px/)
    expect(Number(v!.args[1])).toBeCloseTo(CX, 5)
    // footer 在最低 chip 之下
    const lowestChipBottom = Math.max(...cellFills(calls).map((c) => Number(c.args[1]) + Number(c.args[3])))
    expect(Number(v!.args[2])).toBeGreaterThan(lowestChipBottom)
    engine.detach()
  })

  it('Volume Unit = coin：数字保留 2 位小数，footer 用原始量', () => {
    // 5 字符（12.00）在 30px 半格放不下（TapeDelta：有位置才画数字）→ bar 放宽到 120（chipW 90）
    const { engine, calls } = mount({ volumeUnit: 'coin', barWidthDefault: 120 })
    draw(engine)
    expect(texts(calls).some((c) => c.args[0] === '12.00')).toBe(true)
    expect(texts(calls).some((c) => c.args[0] === 'V: 50.00')).toBe(true)
    expect(texts(calls).some((c) => c.args[0] === 'D: +4.00')).toBe(true)
    engine.detach()
  })
})

describe('§3 Basic cell shape', () => {
  it('bidAsk：每行两个等宽半格（chipW/2），底色 alpha = 0.18 + 0.72 × 本 bar 单边归一', () => {
    // CERE-344 起失衡 Cell Highlights 默认开：POC 行 ask 18 vs 下档 bid 7 = 2.57× ≥ 250% 会再 +0.15；这里只验基线 alpha，关掉它（tint 见 engine.imbalance.test.ts）
    const { engine, calls } = mount({ cellShape: 'basic', imbalanceCellHighlights: false })
    draw(engine)
    const sells = fills(calls).filter(isSell)
    const buys = fills(calls).filter(isBuy)
    expect(sells).toHaveLength(3)
    expect(buys).toHaveLength(3)
    for (const c of [...sells, ...buys]) expect(Number(c.args[2])).toBeCloseTo(CHIP_W / 2, 5)
    for (const c of sells) expect(Number(c.args[0])).toBeCloseTo(CHIP_X, 5)
    for (const c of buys) expect(Number(c.args[0])).toBeCloseTo(CHIP_X + CHIP_W / 2, 5)
    // POC 行 ask 18/18 → alpha 0.9；bid 12/18 → 0.18 + 0.72 × 0.667 = 0.66
    const alphas = (arr: Call[]) => arr.map((c) => alphaOf(c.fillStyle)).sort((a, b) => a - b)
    expect(alphas(buys)[2]).toBeCloseTo(0.9, 2)
    expect(alphas(sells)[2]).toBeCloseTo(0.66, 2)
    // 数字各自居中在半格
    const bidT = texts(calls).find((c) => c.args[0] === '1.2K')
    expect(bidT?.textAlign).toBe('center')
    expect(Number(bidT?.args[1])).toBeCloseTo(CHIP_X + CHIP_W / 4, 5)
    // POC 金框包住整个 chip
    const poc = strokes(calls).find((c) => c.strokeStyle === POC)
    expect(Number(poc?.args[2])).toBeCloseTo(CHIP_W - 1, 5)
    // basic 不画实体外框
    expect(strokes(calls).some((c) => String(c.strokeStyle).startsWith('rgba(239, 83, 80, 0.9)'))).toBe(false)
    engine.detach()
  })

  it('Color Intensity 150% 把 alpha 乘 1.5（钳到 1）', () => {
    const { engine, calls } = mount({ cellShape: 'basic', colorIntensity: 150 })
    draw(engine)
    const buys = fills(calls).filter(isBuy).map((c) => alphaOf(c.fillStyle)).sort((a, b) => a - b)
    expect(buys[2]).toBeCloseTo(1, 5) // 0.9 × 1.5 → 1
    expect(buys[0]).toBeCloseTo((0.18 + 0.72 * (3 / 18)) * 1.5, 2)
    engine.detach()
  })
})

describe('§2 Delta / Volume 模式', () => {
  it('delta（advanced）：单条居中，宽 = 14 + |Δ|/max|Δ| × (chipW − 14)，色随符号，数字带符号', () => {
    const { engine, calls } = mount({ clusterKind: 'delta' })
    draw(engine)
    const pos = fills(calls).filter(isBuy)
    const neg = fills(calls).filter(isSell)
    expect(pos).toHaveLength(2) // +2, +6
    expect(neg).toHaveLength(1) // −4
    const wOf = (c: Call) => Number(c.args[2])
    const maxW = Math.max(...pos.map(wOf))
    expect(maxW).toBeCloseTo(CHIP_W, 5) // |+6| 是最大 → 满宽
    expect(wOf(neg[0])).toBeCloseTo(14 + (4 / 6) * (CHIP_W - 14), 5)
    for (const c of [...pos, ...neg]) expect(Number(c.args[0]) + wOf(c) / 2).toBeCloseTo(CX, 5)
    expect(texts(calls).some((c) => c.args[0] === '+600')).toBe(true) // 6 × 100.01 USD
    expect(texts(calls).some((c) => c.args[0] === '-400')).toBe(true)
    engine.detach()
  })

  it('volume Mono（默认）：中性色，alpha 随量；Delta-tinted 随符号取色', () => {
    const mono = mount({ clusterKind: 'volume' })
    draw(mono.engine)
    const neutral = fills(mono.calls).filter((c) => String(c.fillStyle).startsWith(NEUTRAL))
    expect(neutral).toHaveLength(3)
    expect(fills(mono.calls).some(isBuy)).toBe(false)
    expect(texts(mono.calls).some((c) => c.args[0] === '3.0K')).toBe(true) // POC 30 × 100.01
    mono.engine.detach()

    const tinted = mount({ clusterKind: 'volume', volumeColoring: 'deltaTinted' })
    draw(tinted.engine)
    expect(fills(tinted.calls).filter(isBuy)).toHaveLength(2)
    expect(fills(tinted.calls).filter(isSell)).toHaveLength(1)
    tinted.engine.detach()
  })
})

describe('§4 LOD 三档', () => {
  it('bar 40px → blocks：有 chip 无数字无 footer；bar 20px → 只画蜡烛（影线 + 细实体框）', () => {
    const blocks = mount({ barWidthDefault: 40 })
    draw(blocks.engine)
    expect(cellFills(blocks.calls).length).toBeGreaterThan(0)
    expect(texts(blocks.calls).some((c) => String(c.args[0]).startsWith('V:'))).toBe(false)
    expect(texts(blocks.calls).some((c) => c.fillStyle === WHITE)).toBe(false)
    blocks.engine.detach()

    const candles = mount({ barWidthDefault: 20 })
    draw(candles.engine)
    expect(cellFills(candles.calls)).toHaveLength(0)
    expect(candles.calls.some((c) => c.fn === 'stroke' && String(c.strokeStyle).startsWith('rgba(239, 83, 80, 0.9)'))).toBe(true)
    expect(strokes(candles.calls).some((c) => String(c.strokeStyle).startsWith('rgba(239, 83, 80, 0.9)'))).toBe(true)
    candles.engine.detach()
  })

  it('行高 < 字高 + 2 时即便 bar 够宽也降到 blocks', () => {
    // 60 档 × 0.01 = 0.6 的价格范围塞进 480px → 行高 ≈ 8px
    const levels: Array<[number, number, number]> = Array.from({ length: 60 }, (_, k) => [Number((100 + k * 0.01).toFixed(2)), 5, 5])
    const { engine, calls } = mount({ footprintPriceGrouping: 1 })
    draw(engine, [bar(T0, levels)])
    expect(cellFills(calls).length).toBeGreaterThan(0)
    expect(texts(calls).some((c) => c.fillStyle === WHITE)).toBe(false)
    engine.detach()
  })
})

describe('§5 色板', () => {
  it('classic / sapphire / mono / reversed / inherit 各取对应 sell/buy', () => {
    const cases: Array<[string, string, string]> = [
      ['classic', P.classic.sell, P.classic.buy],
      ['sapphire', P.sapphire.sell, P.sapphire.buy],
      ['mono', P.mono.sell, P.mono.buy],
      ['reversed', P.reversed.sell, P.reversed.buy],
    ]
    for (const [name, sell, buy] of cases) {
      const { engine, calls } = mount({ footprintColors: name as 'classic' })
      draw(engine)
      expect(fills(calls).some((c) => String(c.fillStyle).startsWith(rgbPrefix(sell)))).toBe(true)
      expect(fills(calls).some((c) => String(c.fillStyle).startsWith(rgbPrefix(buy)))).toBe(true)
      engine.detach()
    }
    // inherit：跟随主题 up/down（默认主题 #26a69a / #ef5350）
    const { engine, calls } = mount({ footprintColors: 'inherit' })
    draw(engine)
    expect(fills(calls).some((c) => String(c.fillStyle).startsWith('rgba(38, 166, 154'))).toBe(true)
    expect(fills(calls).some((c) => String(c.fillStyle).startsWith('rgba(239, 83, 80'))).toBe(true)
    engine.detach()
  })

  it('Font Size XL → 14px；S → 10px', () => {
    const xl = mount({ fontSizeKey: 'xl' })
    draw(xl.engine)
    expect(texts(xl.calls).find((c) => c.fillStyle === WHITE)?.font).toMatch(/^14px/)
    xl.engine.detach()
    const s = mount({ fontSizeKey: 's' })
    draw(s.engine)
    expect(texts(s.calls).find((c) => c.fillStyle === WHITE)?.font).toMatch(/^10px/)
    s.engine.detach()
  })
})

describe('§7 POC Marker 四态（CERE-331，默认 Both）+ bar 级 Value Area', () => {
  const GLOW = 'rgba(228, 179, 61, 0.35)'
  const glows = (calls: Call[]) => strokes(calls).filter((c) => c.strokeStyle === GLOW)
  const ticks = (calls: Call[]) => calls.filter((c) => c.fn === 'stroke' && c.strokeStyle === POC && c.lineWidth === 2)
  const lineStrokes = (calls: Call[]) => calls.filter((c) => c.fn === 'stroke')

  it('四态的 stroke 调用差异：off 只有 1px 金框；glow 多一次 lineWidth 4 的 strokeRect；ticks 多两次 2px 金色 stroke；both 全有', () => {
    const off = mount({ pocMarker: 'off' })
    draw(off.engine)
    expect(strokes(off.calls).filter((c) => c.strokeStyle === POC)).toHaveLength(1)
    expect(glows(off.calls)).toHaveLength(0)
    expect(ticks(off.calls)).toHaveLength(0)
    off.engine.detach()

    const glow = mount({ pocMarker: 'glow' })
    draw(glow.engine)
    expect(glows(glow.calls)).toHaveLength(1)
    expect(glows(glow.calls)[0].lineWidth).toBe(4)
    expect(ticks(glow.calls)).toHaveLength(0)
    // glow 描边在 1px 金框之前（金框压在光晕之上）
    const gi = strokes(glow.calls).findIndex((c) => c.strokeStyle === GLOW)
    const fi = strokes(glow.calls).findIndex((c) => c.strokeStyle === POC)
    expect(gi).toBeLessThan(fi)
    // 光晕包住 chip：路径 x = chipX − 2 … 宽 chipW + 4
    expect(Number(glows(glow.calls)[0].args[0])).toBeCloseTo(CHIP_X - 2, 5)
    expect(Number(glows(glow.calls)[0].args[2])).toBeCloseTo(CHIP_W + 4, 5)
    glow.engine.detach()

    const tk = mount({ pocMarker: 'ticks' })
    draw(tk.engine)
    expect(glows(tk.calls)).toHaveLength(0)
    expect(ticks(tk.calls)).toHaveLength(2)
    tk.engine.detach()

    const both = mount({ pocMarker: 'both' })
    draw(both.engine)
    expect(glows(both.calls)).toHaveLength(1)
    expect(ticks(both.calls)).toHaveLength(2)
    // stroke 总数：off 最少，ticks 比 off 多 2
    expect(lineStrokes(both.calls).length - lineStrokes(off.calls).length).toBe(2)
    both.engine.detach()

    const dflt = mount()
    draw(dflt.engine)
    expect(glows(dflt.calls)).toHaveLength(1)
    expect(ticks(dflt.calls)).toHaveLength(2)
    dflt.engine.detach()
  })

  it('blocks LOD（barW 40）：glow 照画、ticks 不画；setOptions 非法枚举忽略', () => {
    const { engine, calls } = mount({ barWidthDefault: 40 })
    draw(engine)
    expect(glows(calls)).toHaveLength(1)
    expect(ticks(calls)).toHaveLength(0)
    calls.length = 0
    engine.setOptions({ pocMarker: 'neon' as unknown as 'off' })
    pumpFrame()
    expect(glows(calls)).toHaveLength(1)
    calls.length = 0
    engine.setOptions({ pocMarker: 'off' })
    pumpFrame()
    expect(glows(calls)).toHaveLength(0)
    engine.detach()
  })

  it('showValueArea：三档 bar 70% → VAH 100.02 / VAL 100.01 两块 3px 淡金标记 + 细轨，贴在 chip 左缘外', () => {
    const { engine, calls } = mount({ pocMarker: 'off', showValueArea: true })
    draw(engine)
    const marks = fills(calls).filter((c) => String(c.fillStyle).startsWith('rgba(228, 179, 61'))
    expect(marks).toHaveLength(3)
    for (const m of marks) {
      expect(Number(m.args[0])).toBeCloseTo(CHIP_X - 4, 5)
      expect(Number(m.args[2])).toBe(3)
    }
    // VAH 行在 VAL 行之上；两块实心之间的细轨 alpha 0.3
    const caps = marks.filter((m) => alphaOf(m.fillStyle) === 0.85)
    expect(caps).toHaveLength(2)
    expect(Number(caps[0].args[1])).toBeLessThan(Number(caps[1].args[1]))
    expect(marks.some((m) => alphaOf(m.fillStyle) === 0.3)).toBe(true)
    engine.detach()
  })

  it('developingPoc：折线点数 = 可见 bar 数（同一 session 一条连续折线）；sessionValueArea：VAH / POC / VAL 三条虚线 + 文字', () => {
    const bars = [
      oneBar(T0),
      bar(T0 + 60, [[100.02, 3, 3], [100.01, 8, 8], [100.0, 1, 1]]),
      bar(T0 + 120, [[100.03, 30, 30], [100.02, 1, 1]]),
      bar(T0 + 180, [[100.02, 2, 2], [100.01, 1, 1]]),
    ]
    const dev = mount({ pocMarker: 'off', developingPoc: true })
    draw(dev.engine, bars)
    const si = dev.calls.findIndex((c) => c.fn === 'stroke' && c.strokeStyle === 'rgba(228, 179, 61, 0.9)' && c.lineWidth === 1.5)
    expect(si).toBeGreaterThan(0)
    let bi = si
    while (bi > 0 && dev.calls[bi].fn !== 'beginPath') bi--
    const pts = dev.calls.slice(bi, si).filter((c) => c.fn === 'moveTo' || c.fn === 'lineTo')
    expect(pts).toHaveLength(bars.length)
    expect(pts[0].fn).toBe('moveTo')
    expect(pts.slice(1).every((c) => c.fn === 'lineTo')).toBe(true)
    // 折线 x = 各 bar 中心，从左到右
    const xs = pts.map((c) => Number(c.args[0]))
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    expect(xs[xs.length - 1]).toBeCloseTo(CX, 5)
    dev.engine.detach()

    const sva = mount({ pocMarker: 'off', sessionValueArea: true, sessionValueAreaRange: 'visible' })
    draw(sva.engine, bars)
    const labels = texts(sva.calls).map((c) => c.args[0])
    expect(labels).toEqual(expect.arrayContaining(['VAH', 'POC', 'VAL']))
    expect(sva.calls.filter((c) => c.fn === 'stroke' && c.strokeStyle === 'rgba(228, 179, 61, 0.7)')).toHaveLength(1)
    expect(sva.calls.filter((c) => c.fn === 'stroke' && c.strokeStyle === 'rgba(228, 179, 61, 0.45)')).toHaveLength(2)
    sva.engine.detach()
  })
})

describe('§9 附加：Naked POC（默认关）', () => {
  it('开启后 naked 的 POC chip 橙色 2px 边，filled 1px', () => {
    // bar0 POC 100.01；bar1 覆盖 100.01 → bar0 filled；bar1 自身最后一根 → naked
    const bars = [oneBar(T0), bar(T0 + 60, [[100.02, 3, 3], [100.01, 8, 8], [100.0, 1, 1]])]
    const off = mount()
    draw(off.engine, bars)
    expect(strokes(off.calls).some((c) => c.strokeStyle === '#ff9800')).toBe(false)
    off.engine.detach()

    const on = mount({ showNakedPoc: true })
    draw(on.engine, bars)
    const orange = strokes(on.calls).filter((c) => c.strokeStyle === '#ff9800')
    expect(orange.map((c) => c.lineWidth).sort()).toEqual([1, 2])
    on.engine.detach()
  })
})

describe('快捷键 1–7 = CLUSTER_KIND_ORDER（TapeDelta 三种在前，ATAS 四种在后；CERE-329）', () => {
  it('悬停画布时 1..7 依次 bidAsk/delta/deltaCentered/volume/table/trades/time；8 忽略；输入框内忽略', () => {
    const { engine, listeners } = mount()
    draw(engine)
    const seen: string[] = []
    engine.setOnClusterKindChange((k) => seen.push(k))
    const keydown = windowListeners.get('keydown')!
    const key = (k: string, extra: Record<string, unknown> = {}) =>
      keydown({ key: k, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'CANVAS' }, ...extra } as unknown as Event)
    key('2')
    expect(engine.clusterMode).toBe('bidAsk') // 未悬停不响应
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 300, clientY: 200 } as unknown as Event)
    key('2')
    expect(engine.clusterMode).toBe('delta')
    key('8')
    expect(engine.clusterMode).toBe('delta')
    key('3', { target: { tagName: 'INPUT' } })
    expect(engine.clusterMode).toBe('delta')
    key('3')
    expect(engine.clusterMode).toBe('deltaCentered')
    key('4')
    expect(engine.clusterMode).toBe('volume')
    key('5')
    expect(engine.clusterMode).toBe('table')
    key('6')
    expect(engine.clusterMode).toBe('trades')
    key('7')
    expect(engine.clusterMode).toBe('time')
    key('1')
    expect(seen).toEqual(['delta', 'deltaCentered', 'volume', 'table', 'trades', 'time', 'bidAsk'])
    engine.detach()
  })
  it('setOptions 接受七种 clusterKind；未知值忽略', () => {
    const { engine } = mount()
    for (const k of ['deltaCentered', 'table', 'trades', 'time'] as const) {
      engine.setOptions({ clusterKind: k })
      expect(engine.clusterMode).toBe(k)
    }
    engine.setOptions({ clusterKind: 'heatmap' as unknown as 'table' })
    expect(engine.clusterMode).toBe('time')
    engine.detach()
  })
})

describe('General 组（CERE-330）经 setOptions 热更新到画面', () => {
  it('colorMode custom：fills 用 customColors（买 #112233 / 卖 #445566）；非法 hex 忽略；回到 default 恢复色板', () => {
    const { engine, calls } = mount()
    engine.setOptions({ colorMode: 'custom', customColors: { up: '#112233', down: '#445566' } })
    draw(engine)
    expect(fills(calls).some((c) => String(c.fillStyle).startsWith('rgba(17, 34, 51'))).toBe(true)
    expect(fills(calls).some((c) => String(c.fillStyle).startsWith('rgba(68, 85, 102'))).toBe(true)
    expect(fills(calls).some(isBuy)).toBe(false)
    calls.length = 0
    engine.setOptions({ customColors: { up: 'blue', down: '#445566' } })
    pumpFrame()
    expect(fills(calls).some((c) => String(c.fillStyle).startsWith('rgba(17, 34, 51'))).toBe(true)
    calls.length = 0
    engine.setOptions({ colorMode: 'default' })
    pumpFrame()
    expect(fills(calls).some(isBuy)).toBe(true)
    engine.detach()
  })
  it('maxVolumeFilter / minTextWidth / numberFormat：过滤档不画、数字消失、raw 不缩写；非法值（负数 / 未知枚举）落回关', () => {
    // 关掉失衡 Cell Highlights（CERE-344 默认开）：否则 POC 档的失衡数字取失衡色，不再是白色 fpText，计数会少 1
    const { engine, calls } = mount({ imbalanceCellHighlights: false })
    // 足迹档位数字 = 白色 fpText（footer 是 labelText / 买卖色，轴刻度是主题 text 色）
    const numbers = () => texts(calls).filter((c) => c.fillStyle === WHITE)
    draw(engine)
    const baseFills = cellFills(calls).length
    const baseNumbers = numbers().length
    expect(baseNumbers).toBe(6)
    calls.length = 0
    engine.setOptions({ maxVolumeFilter: 25 })
    pumpFrame()
    expect(cellFills(calls).length).toBeLessThan(baseFills)
    expect(numbers().length).toBe(2) // 只剩 POC 档（总量 30）
    calls.length = 0
    engine.setOptions({ maxVolumeFilter: -5, minTextWidth: 999 })
    pumpFrame()
    expect(cellFills(calls).length).toBe(baseFills)
    expect(numbers()).toHaveLength(0)
    expect(texts(calls).some((c) => String(c.args[0]).startsWith('V:'))).toBe(true) // footer 不受最小文本宽影响
    calls.length = 0
    engine.setOptions({ minTextWidth: 0, numberFormat: 'raw' })
    pumpFrame()
    expect(numbers().length).toBe(baseNumbers)
    expect(numbers().some((c) => /^\d{4}$/.test(String(c.args[0])))).toBe(true)
    expect(numbers().some((c) => /K$/.test(String(c.args[0])))).toBe(false)
    calls.length = 0
    engine.setOptions({ numberFormat: 'bogus' as unknown as 'auto' })
    pumpFrame()
    expect(numbers().some((c) => /K$/.test(String(c.args[0])))).toBe(false) // 仍是 raw：未知枚举被忽略
    engine.detach()
  })
})

describe('RENDERING-SPEC §5 子面板与分隔手柄（默认关，显式开启后仍可用）', () => {
  const bars = () => [oneBar(T0), oneBar(T0 + 60), oneBar(T0 + 120)]

  it('默认不画 DELTA / CVD 标签；开启后画', () => {
    const off = mount()
    draw(off.engine, bars())
    const labels = texts(off.calls).map((c) => String(c.args[0]))
    expect(labels).not.toContain('DELTA')
    expect(labels).not.toContain('CVD')
    off.engine.detach()

    const on = mount({ showDeltaPane: true, showCvdPane: true })
    draw(on.engine, bars())
    const l2 = texts(on.calls).map((c) => String(c.args[0]))
    expect(l2).toContain('DELTA')
    expect(l2).toContain('CVD')
    on.engine.detach()
  })

  it('拖分隔手柄改高度，双击手柄复位', () => {
    const { engine, listeners } = mount({ showDeltaPane: true })
    draw(engine, bars())
    // CERE-333：Delta strip 默认 72px（delta-histogram.md §2）
    expect(engine.paneLayout.delta).toBe(72)
    const dividerY = 404 + 2 // avail 480 − (72 + 4)
    const ev = (type: string, y: number) =>
      listeners.get(type)!({ pointerId: 1, pointerType: 'mouse', clientX: 300, clientY: y, preventDefault: () => {} } as unknown as Event)
    ev('pointerdown', dividerY)
    ev('pointermove', dividerY - 40)
    ev('pointerup', dividerY - 40)
    expect(engine.paneLayout.delta).toBe(112)
    expect(engine.viewOffset).toBe(0)
    pumpFrame()
    listeners.get('dblclick')!({ clientX: 300, clientY: 480 - 116 + 2 } as unknown as Event)
    expect(engine.paneLayout.delta).toBe(72)
    engine.detach()
  })

  it('指针悬停在 Delta 面板：tooltip "Bar n | Delta | Buy | Sell"', () => {
    const { engine, calls, listeners } = mount({ showDeltaPane: true })
    draw(engine, bars())
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 800, clientY: 420 } as unknown as Event)
    pumpFrame()
    const lines = texts(calls).map((c) => String(c.args[0]))
    expect(lines.some((l) => /^Bar 2 \| Delta: \+4 \| Buy: 27 \| Sell: 23$/.test(l))).toBe(true)
    engine.detach()
  })
})
