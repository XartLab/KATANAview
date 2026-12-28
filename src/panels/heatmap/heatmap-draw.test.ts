// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { TIME_AXIS_HEIGHT, heatBackground, plotColors } from './heatmap-view'
import { PALETTES } from './palettes'
import { formatTime } from '../../time/format'
import {
  drawOverlay,
  drawTicks3d,
  lineWidth,
  priceAxisWidth,
  priceTickEvery,
  spreadLabels,
  volumeParts,
  formatCvd,
  snapTo,
  timeTickEvery,
  type OverlayInput,
  type Ticks3dInput,
} from './heatmap-draw'
import type { HeatmapColors } from './heatmap-view'

/** 记下画了什么的假画布：矩形、文字、线段（按描边时的颜色与虚线）。 */
function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string }[] = []
  const texts: { text: string; x: number; y: number; fill: string }[] = []
  const strokes: { color: string; width: number; dashed: boolean; points: [number, number][] }[] = []
  const halos: { text: string; stroke: string; width: number }[] = []
  let path: [number, number][] = []
  let dash: number[] = []
  const g = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {
      rects.length = 0
      texts.length = 0
      strokes.length = 0
    },
    save() {},
    restore() {},
    clip() {},
    rect() {},
    beginPath() {
      path = []
    },
    moveTo(x: number, y: number) {
      path.push([x, y])
    },
    lineTo(x: number, y: number) {
      path.push([x, y])
    },
    stroke() {
      strokes.push({
        color: String(this.strokeStyle),
        width: this.lineWidth,
        dashed: dash.length > 0,
        points: [...path],
      })
    },
    setLineDash(next: number[]) {
      dash = next
    },
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle) })
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, fill: String(this.fillStyle) })
    },
    strokeText(text: string) {
      halos.push({ text, stroke: String(this.strokeStyle), width: this.lineWidth })
    },
    lineJoin: 'miter',
    measureText(text: string) {
      return { width: text.length * 6 }
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts, strokes, halos }
}

const colors: HeatmapColors = {
  background: '#101010',
  axis: '#111111',
  crosshairInk: '#121212',
  chipInk: {},
  text: '#eeeeee',
  muted: '#888888',
  grid: '#222222',
  ask: '#ff0000',
  bid: '#00ff00',
  buy: '#00aa00',
  sell: '#aa0000',
  now: '#ffcc00',
  poc: '#ffaa00',
  valueArea: '#dddddd',
  crosshair: '#cccccc',
  labelText: '#000001',
  plot: {
    text: '#eeeeee',
    muted: '#888888',
    grid: '#222222',
    now: '#ffcc00',
    crosshair: '#cccccc',
    background: '#101010',
  },
}

// 400 × 200 的画面：时间 [0, 10000]，档 [100, 110)（每档 20 像素），一档 0.5 元。
const base: OverlayInput = {
  width: 470,
  height: 200 + TIME_AXIS_HEIGHT,
  plotWidth: 400,
  plotHeight: 200,
  window: { left: 0, right: 10_000, bottom: 99.5, top: 109.5 },
  levelPrice: 0.5,
  decimals: 1,
  colors,
  font: '11px monospace',
  ratio: 1,
  now: null,
  labels: null,
  depth: null,
  volume: null,
  volumeMode: 'split',
  volumeByDelta: false,
  lastPrice: null,
  cvd: null,
  crosshair: null,
}

describe('热力图的文字层', () => {
  it('价格刻度隔得够开：每档 40 像素时每档一个，每档 4 像素时 10 档一个', () => {
    expect(priceTickEvery(40)).toBe(1)
    expect(priceTickEvery(10)).toBe(5)
    expect(priceTickEvery(4)).toBe(10)
  })

  it('时间刻度隔得够开（标签带毫秒，隔 120 像素以上）', () => {
    expect(timeTickEvery(120_000 / 655)).toBe(30_000)
    expect(timeTickEvery(1)).toBe(200)
    const date = new Date(2026, 9, 7, 9, 5, 3, 7).getTime()
    expect(formatTime(date, true)).toBe('09:05:03.007')
    expect(formatTime(date, false)).toBe('09:05:03')
  })

  it('价格轴宽度按最长的标签量，至少 56 像素', () => {
    const { g } = recorder()
    expect(priceAxisWidth(g, '11px sans-serif', '96000.0')).toBe(Math.max(56, 7 * 6 + 16))
    expect(priceAxisWidth(g, '11px sans-serif', '1234567890.12')).toBe(13 * 6 + 16)
  })

  it('价格轴：每档的价格写在档的中间；坐标轴区画实底', () => {
    const { g, rects, texts } = recorder()
    drawOverlay(g, base)
    const labels = texts.filter((text) => text.x === 400 + 8)
    expect(labels.map((text) => text.text)).toContain('52.0')
    // 第 104 档（52.0 元）的中间在 y = 200 − (104 − 99.5) × 20 = 110。
    expect(labels.find((text) => text.text === '52.0')!.y).toBe(110)
    expect(rects.some((rect) => rect.x === 400 && rect.w === 70 && rect.fill === colors.axis)).toBe(true)
  })

  it('买一卖一：价格轴上卖一红底、买一绿底标签，字用标签色（线由 GPU 层画）', () => {
    const { g, strokes, rects, texts } = recorder()
    drawOverlay(g, { ...base, labels: { bid: 104, ask: 105 } })
    expect(strokes.some((stroke) => stroke.color === colors.ask || stroke.color === colors.bid)).toBe(false)
    expect(rects.some((rect) => rect.fill === colors.ask && rect.x === 401)).toBe(true)
    expect(rects.some((rect) => rect.fill === colors.bid && rect.x === 401)).toBe(true)
    expect(texts.some((text) => text.text === '52.5' && text.fill === colors.labelText)).toBe(true)
  })

  it('价格线短名：最新、买一、卖一各一块同色的小标签，接在价格标签左边（跟价格连成一个标签），不给名字就没有', () => {
    const names = { last: '最新', bid: '买一', ask: '卖一' }
    const on = recorder()
    drawOverlay(on.g, { ...base, labels: { bid: 104, ask: 106 }, lastPrice: 52.2, names })
    // 第 104、106 档在 y = 110、70，最新价 52.2 在 y = 102，三个标签各占 16 像素高：标签间距 ≥ 8 的两两不叠。
    for (const [name, fill] of [
      ['买一', colors.bid],
      ['卖一', colors.ask],
      ['最新', colors.text],
    ] as const) {
      const text = on.texts.find((item) => item.text === name)!
      expect(text.fill).toBe(colors.labelText)
      // 名字的底跟价格标签同色，右边贴着价格轴（x = 400 起、401 是价格标签的底）：字宽 2 × 6 + 两边各 5 = 22，所以从 378 起。
      expect(on.rects.some((rect) => rect.fill === fill && rect.x === 378 && rect.x + rect.w === 401)).toBe(true)
      expect(text.x).toBe(378 + 5)
    }
    const off = recorder()
    drawOverlay(off.g, { ...base, labels: { bid: 104, ask: 106 }, lastPrice: 52.2 })
    expect(off.texts.map((item) => item.text)).not.toContain('买一')
  })

  it('价格轴上的标签挨得太近时从上往下推开到刚好挨着（短名跟着标签走），没挤在一起的不动', () => {
    expect(spreadLabels([100, 200])).toEqual([100, 200])
    expect(spreadLabels([100, 110])).toEqual([100, 116])
    // 三个挤在一起：按位置排，每个比上一个低 16；返回的次序跟传入的一致。
    expect(spreadLabels([110, 102, 70])).toEqual([118, 102, 70])
    expect(spreadLabels([102, 110, 104])).toEqual([102, 134, 118])
  })

  it('买一卖一贴得近（相邻两档）：两个标签推开，不叠在一起', () => {
    const { g, rects } = recorder()
    drawOverlay(g, { ...base, labels: { bid: 104, ask: 105 }, names: { last: '最新', bid: '买一', ask: '卖一' } })
    const ask = rects.find((rect) => rect.fill === colors.ask && rect.x === 401)!
    const bid = rects.find((rect) => rect.fill === colors.bid && rect.x === 401)!
    // 一档 20 像素，标签高 16：本来不叠，不该被推。
    expect(bid.y - (ask.y + ask.h)).toBe(4)
  })

  it('时间刻度一律到毫秒（照 ATAS Web）', () => {
    const { g, texts } = recorder()
    drawOverlay(g, base)
    const ticks = texts.filter((text) => text.y === 200 + TIME_AXIS_HEIGHT / 2)
    expect(ticks.length).toBeGreaterThan(0)
    expect(ticks.every((text) => /\.\d{3}$/.test(text.text))).toBe(true)
  })

  it('「现在」线、订单簿条（每档撑满、相邻两档连成一片，最大的最长）、成交量（买卖分开）', () => {
    const { g, rects } = recorder()
    drawOverlay(g, {
      ...base,
      now: 8_500,
      depth: [
        { level: 106, amount: 10, side: 'ask' },
        { level: 105, amount: 8, side: 'ask' },
        { level: 103, amount: 5, side: 'bid' },
      ],
      volume: [{ x: 10, width: 4, buy: 2, sell: 1, count: 3 }],
    })
    expect(rects.find((rect) => rect.fill === colors.now)!.x).toBe(340)
    const [high, low] = rects.filter((rect) => rect.fill === colors.ask && rect.y < 200)
    const bid = rects.find((rect) => rect.fill === colors.bid && rect.y < 200)!
    expect(high.x + high.w).toBe(400)
    // 每档 20 像素：一条正好 20 高，上一档的下边就是下一档的上边。
    expect([high.h, low.h]).toEqual([20, 20])
    expect(high.y + high.h).toBe(low.y)
    expect(high.w).toBe(2 * bid.w)
    const buy = rects.find((rect) => rect.fill === colors.buy)!
    const sell = rects.find((rect) => rect.fill === colors.sell)!
    expect(buy.h).toBe(2 * sell.h)
    expect(sell.x).toBeGreaterThan(buy.x)
  })

  it('175% 缩放：「现在」线、订单簿条的边都落在整物理像素上，细线是整数个物理像素宽', () => {
    const { g, rects } = recorder()
    drawOverlay(g, {
      ...base,
      ratio: 1.75,
      now: 8_437,
      depth: [
        { level: 105, amount: 10, side: 'ask' },
        { level: 104, amount: 7, side: 'ask' },
      ],
    })
    const onPixel = (css: number) => Math.abs(css * 1.75 - Math.round(css * 1.75)) < 1e-9
    const now = rects.find((rect) => rect.fill === colors.now)!
    expect(onPixel(now.x) && onPixel(now.w)).toBe(true)
    for (const bar of rects.filter((rect) => rect.fill === colors.ask && rect.y < 200)) {
      expect([bar.x, bar.y, bar.x + bar.w, bar.y + bar.h].every(onPixel)).toBe(true)
    }
    expect(lineWidth(1, 1.75) * 1.75).toBeCloseTo(2)
    expect(snapTo(1.75)(10.3) * 1.75).toBeCloseTo(18)
  })

  it('十字线：虚线，价格轴与时间轴上各一个读数（时间到毫秒），没有提示框', () => {
    const { g, strokes, texts } = recorder()
    drawOverlay(g, { ...base, crosshair: { x: 200, y: 110 } })
    expect(strokes.some((stroke) => stroke.color === colors.crosshair && stroke.dashed)).toBe(true)
    expect(texts.some((text) => text.text === '52.0' && text.fill === colors.crosshairInk)).toBe(true)
    expect(texts.some((text) => text.text === formatTime(5_000, true))).toBe(true)
    // 光标在坐标轴区：不画十字线。
    const off = recorder()
    drawOverlay(off.g, { ...base, crosshair: { x: 450, y: 110 } })
    expect(off.strokes.some((stroke) => stroke.color === colors.crosshair)).toBe(false)
  })
})

// 3D 的刻度：地面铺满画布（400 × 300，x 时间、z 是负的档），用一个斜着的假投影代替镜头；镜头在前面（z 是正的）。
describe('热力图 3D 的刻度', () => {
  const project = (x: number, y: number, z: number): [number, number] => [40 + x * 0.8 - z * 0.2, 260 + z * 0.9 - y]
  const ticks: Ticks3dInput = {
    width: 400,
    height: 300,
    window: base.window,
    levelPrice: 0.5,
    decimals: 1,
    colors,
    font: '11px monospace',
    now: 5_000,
    project,
    eye: { x: 300, z: 500 },
    target: { x: 200, z: -150 },
    labels: null,
    ratio: 1,
  }
  const zOf = (level: number) => -((level - 99.5) / 10) * 300
  const prices = <T extends { text: string }>(texts: T[]) => texts.filter((text) => !text.text.includes(':'))
  const times = <T extends { text: string }>(texts: T[]) => texts.filter((text) => text.text.includes(':'))
  /** 标出来的字占的框（假画布量字宽是 6 像素一个字）；价格按左对齐、时间按居中，高 16。 */
  const boxes = (texts: { text: string; x: number; y: number }[]) =>
    texts.map((text) => {
      const w = text.text.length * 6
      return text.text.includes(':') ? [text.x - w / 2, text.y, w, 16] : [text.x, text.y - 8, w, 16]
    })

  it('价格刻度沿「现在」那一刻的地面边、标在时间往后的那边；时间刻度沿靠镜头的地面边、标在下面；不标高度', () => {
    const { g, texts, rects, strokes } = recorder()
    drawTicks3d(g, ticks)
    const priced = prices(texts)
    expect(priced.length).toBeGreaterThan(1)
    for (const text of priced) {
      const [x, y] = project(200, 0, zOf(Number(text.text) / 0.5))
      expect(text.x).toBeCloseTo(x + 6)
      expect(text.y).toBeCloseTo(y)
      expect(text.fill).toBe(colors.text)
    }
    const timed = times(texts)
    expect(timed.length).toBeGreaterThan(0)
    for (const text of timed) expect(text.y).toBeCloseTo(project(0, 0, 0)[1] + 6)
    // 只有字：没有盘口条、成交量条、十字线。
    expect(rects).toEqual([])
    expect(strokes).toEqual([])
  })

  it('没有「现在」时价格刻度沿地面右边', () => {
    const { g, texts } = recorder()
    drawTicks3d(g, { ...ticks, now: null })
    const priced = prices(texts)
    expect(priced.length).toBeGreaterThan(1)
    for (const text of priced) expect(text.x).toBeCloseTo(project(400, 0, zOf(Number(text.text) / 0.5))[0] + 6)
  })

  it('靠镜头那条边投不进画面时，时间刻度退到镜头看着的那条线上；「现在」那条边投不进时价格刻度往右边、再往目标点退', () => {
    // 地面近处（z 接近 0）与右边（x 大）投到画布外面。
    const tall = (x: number, y: number, z: number): [number, number] => [x * 1.5 - 150, 400 + z * 1.5 - y]
    const { g, texts } = recorder()
    drawTicks3d(g, { ...ticks, now: 9_500, project: tall })
    expect(times(texts).length).toBeGreaterThan(1)
    for (const text of times(texts)) expect(text.y).toBeCloseTo(tall(0, 0, -150)[1] + 6)
    expect(prices(texts).length).toBeGreaterThan(1)
    for (const text of prices(texts)) expect(text.x).toBeCloseTo(tall(200, 0, 0)[0] + 6)
  })

  it('镜头从后面看（时间在屏幕上往左走、高价在近处）：时间刻度沿高价那条地面边，价格标在点的左边', () => {
    const mirrored = (x: number, y: number, z: number): [number, number] => [360 - x * 0.8, 50 - z * 0.7 - y]
    const { g, texts } = recorder()
    drawTicks3d(g, { ...ticks, project: mirrored, eye: { x: 100, z: -800 } })
    const priced = prices(texts)
    expect(priced.length).toBeGreaterThan(1)
    for (const text of priced) expect(text.x).toBeCloseTo(mirrored(200, 0, zOf(Number(text.text) / 0.5))[0] - 6)
    expect(times(texts).length).toBeGreaterThan(0)
    for (const text of times(texts)) expect(text.y).toBeCloseTo(mirrored(0, 0, -300)[1] + 6)
  })

  it('远处投得挤：步长按最挤的那头挑，整条同一个步长（不是近处密、远处跳着标）', () => {
    // 近处（低价）一档投得开，远处（高价）挤在一起。
    const { g, texts } = recorder()
    drawTicks3d(g, { ...ticks, project: (x, y, z) => [40 + x * 0.8, 290 - 280 * Math.sqrt(-z / 300) - y] })
    const levels = prices(texts)
      .map((text) => Number(text.text) / 0.5)
      .sort((a, b) => a - b)
    expect(levels.length).toBeGreaterThan(1)
    const steps = new Set(levels.slice(1).map((level, index) => level - levels[index]))
    expect(steps.size).toBe(1)
  })

  it('价格线在画面上横着走：按字宽隔开（字宽加空隙），整条同一个步长', () => {
    // 档沿屏幕横着排，一档 13 像素；价格标签 4 个字（24 像素），加 4 像素空隙要 28 像素：隔两档（26 像素）也不够。
    const sideways = (x: number, y: number, z: number): [number, number] => [
      40 - z * (13 / 30) + x * 0.01,
      150 - y + x * 0.2,
    ]
    const { g, texts } = recorder()
    drawTicks3d(g, { ...ticks, project: sideways })
    const placed = prices(texts).sort((a, b) => a.x - b.x)
    expect(placed.length).toBeGreaterThan(1)
    const levels = placed.map((text) => Number(text.text) / 0.5)
    expect(new Set(levels.slice(1).map((level, index) => level - levels[index])).size).toBe(1)
    for (let index = 1; index < placed.length; index += 1)
      expect(placed[index].x - placed[index - 1].x).toBeGreaterThanOrEqual(28)
  })

  it('标出来的字不叠：价格与时间挤到一块时先标的留下', () => {
    // 档压得很扁，最低那个价格标签落在时间刻度那一排上。
    const { g, texts } = recorder()
    drawTicks3d(g, { ...ticks, project: (x, y, z) => [40 + x * 0.8, 260 + z * 0.1 - y] })
    const placed = boxes(texts)
    expect(placed.length).toBeGreaterThan(1)
    for (let a = 0; a < placed.length; a += 1) {
      for (let b = a + 1; b < placed.length; b += 1) {
        const [p, q] = [placed[a], placed[b]]
        expect(
          p[0] < q[0] + q[2] && q[0] < p[0] + p[2] && p[1] < q[1] + q[3] && q[1] < p[1] + p[3],
          `${texts[a].text} / ${texts[b].text}`,
        ).toBe(false)
      }
    }
  })

  it('投到镜头后面、出了画布的不标；投影坏了（同一点、不是数）也不会卡住', () => {
    for (const broken of [
      () => null,
      (x: number, y: number, z: number): [number, number] => [x + 1_000, z - y],
      (): [number, number] => [10, 10],
      (): [number, number] => [Number.NaN, Number.NaN],
    ]) {
      const { g, texts } = recorder()
      drawTicks3d(g, { ...ticks, project: broken })
      expect(texts).toEqual([])
    }
  })

  it('买一卖一：标在「现在」那条边上那一档投影后的位置、刻度那一边，卖一红底、买一绿底、字用标签色；叠上的普通刻度让开', () => {
    const { g, rects, texts } = recorder()
    drawTicks3d(g, { ...ticks, labels: { bid: 104, ask: 105 } })
    for (const [level, fill, text] of [
      [105, colors.ask, '52.5'],
      [104, colors.bid, '52.0'],
    ] as const) {
      const [x, y] = project(200, 0, zOf(level))
      const rect = rects.find((one) => one.fill === fill)!
      // 框从刻度的位置（投影点往右 6）起，字两边各留 4，高 16、竖着居中。
      expect([rect.x, rect.y, rect.w, rect.h]).toEqual(
        [x + 6, y - 8, text.length * 6 + 8, 16].map((value) => Math.round(value)),
      )
      const label = texts.find((one) => one.text === text && one.fill === colors.labelText)!
      expect([label.x, label.y]).toEqual([x + 6 + 4, y])
      // 同一档的普通刻度让给标签，不再写一遍。
      expect(texts.some((one) => one.text === text && one.fill === colors.text)).toBe(false)
    }
    // 别的档照常标。
    expect(prices(texts).filter((one) => one.fill === colors.text).length).toBeGreaterThan(1)
    // 没有标签时那两档是普通刻度。
    const plain = recorder()
    drawTicks3d(plain.g, ticks)
    expect(plain.texts.some((one) => one.text === '52.0' && one.fill === colors.text)).toBe(true)
  })

  it('买一卖一带短名：写在价格前面，标签的宽度跟着变', () => {
    const { g, rects, texts } = recorder()
    drawTicks3d(g, { ...ticks, labels: { bid: 104, ask: 105 }, names: { last: '最新', bid: '买一', ask: '卖一' } })
    const [x] = project(200, 0, zOf(104))
    const bid = rects.find((rect) => rect.fill === colors.bid)!
    // 「买一 52.0」7 个字符 × 6 + 两边各 4。
    expect([bid.x, bid.w]).toEqual([Math.round(x + 6), 7 * 6 + 8])
    expect(texts.some((item) => item.text === '买一 52.0' && item.fill === colors.labelText)).toBe(true)
    expect(texts.some((item) => item.text === '卖一 52.5' && item.fill === colors.labelText)).toBe(true)
  })

  it('买一卖一跟着镜头走：从后面看时标在投影点的左边；不在看的那段价格里的不标', () => {
    const mirrored = (x: number, y: number, z: number): [number, number] => [360 - x * 0.8, 50 - z * 0.7 - y]
    const { g, rects } = recorder()
    drawTicks3d(g, { ...ticks, project: mirrored, eye: { x: 100, z: -800 }, labels: { bid: 104, ask: 120 } })
    const bid = rects.find((rect) => rect.fill === colors.bid)!
    const [x] = mirrored(200, 0, zOf(104))
    expect(bid.x + bid.w).toBeCloseTo(Math.round(x - 6))
    expect(rects.some((rect) => rect.fill === colors.ask)).toBe(false)
  })

  it('买一卖一叠在一起时上下推开到刚好挨着，靠上的往上', () => {
    // 档压得扁（一档 9 像素），相邻两档的标签（高 16）叠在一起。
    const flat = (x: number, y: number, z: number): [number, number] => [40 + x * 0.8, 260 + z * 0.3 - y]
    const { g, rects } = recorder()
    drawTicks3d(g, { ...ticks, project: flat, labels: { bid: 104, ask: 105 } })
    const ask = rects.find((rect) => rect.fill === colors.ask)!
    const bid = rects.find((rect) => rect.fill === colors.bid)!
    expect(ask.y + ask.h).toBe(bid.y)
    // 推开前两个中心隔 9 像素，各挪 3.5。
    expect(ask.y + 8).toBeCloseTo(flat(200, 0, zOf(105))[1] - 3.5, 0)
  })

  it('175% 缩放：买一卖一标签的底落在整物理像素上', () => {
    const { g, rects } = recorder()
    drawTicks3d(g, { ...ticks, ratio: 1.75, labels: { bid: 104, ask: null } })
    const onPixel = (css: number) => Math.abs(css * 1.75 - Math.round(css * 1.75)) < 1e-9
    const bid = rects.find((rect) => rect.fill === colors.bid)!
    expect([bid.x, bid.y, bid.x + bid.w, bid.y + bid.h].every(onPixel)).toBe(true)
  })

  it('字底下描一圈底色', () => {
    const { g, halos } = recorder()
    drawTicks3d(g, ticks)
    expect(halos.length).toBeGreaterThan(0)
    expect(halos.every((halo) => halo.stroke === colors.background && halo.width === 3)).toBe(true)
  })
})

describe('热力图：最新成交价线、量柱模式、CVD', () => {
  it('最新成交价线：横贯热力区的虚线，价格轴上有同价的标签（用文字色底）；不开就没有', () => {
    // 52.2 元 / 0.5 = 第 104.4 档，在 [99.5, 109.5) 里每档 20 像素：y = 200 − 4.9 × 20 = 102。
    const on = recorder()
    drawOverlay(on.g, { ...base, lastPrice: 52.2 })
    const line = on.strokes.find((stroke) => stroke.color === colors.text && stroke.dashed)!
    expect(line.points).toEqual([
      [0, 102.5],
      [400, 102.5],
    ])
    expect(on.rects.some((rect) => rect.fill === colors.text && rect.x >= 400)).toBe(true)
    expect(on.texts.some((text) => text.text === '52.2' && text.fill === colors.labelText)).toBe(true)
    const off = recorder()
    drawOverlay(off.g, base)
    expect(off.strokes.some((stroke) => stroke.color === colors.text)).toBe(false)
    expect(off.texts.some((text) => text.text === '52.2')).toBe(false)
  })

  it('量柱模式：总量一根、只看买 / 卖一根一色、笔数看笔数、分开仍是买卖各半', () => {
    const bar = { buy: 6, sell: 2, count: 5 }
    expect(volumeParts(bar, 'total', false, colors)).toEqual([{ span: 'full', value: 8, color: colors.muted }])
    expect(volumeParts(bar, 'buys', false, colors)).toEqual([{ span: 'full', value: 6, color: colors.buy }])
    expect(volumeParts(bar, 'sells', false, colors)).toEqual([{ span: 'full', value: 2, color: colors.sell }])
    expect(volumeParts(bar, 'ticks', false, colors)).toEqual([{ span: 'full', value: 5, color: colors.muted }])
    expect(volumeParts(bar, 'split', false, colors).map((part) => [part.span, part.value])).toEqual([
      ['left', 6],
      ['right', 2],
    ])
  })

  it('按 delta 着色：单根的柱按买卖之差的正负着色，相等仍是灰色；分开和只看一边不受影响', () => {
    expect(volumeParts({ buy: 3, sell: 1, count: 4 }, 'total', true, colors)[0].color).toBe(colors.buy)
    expect(volumeParts({ buy: 1, sell: 3, count: 4 }, 'ticks', true, colors)[0].color).toBe(colors.sell)
    expect(volumeParts({ buy: 2, sell: 2, count: 4 }, 'total', true, colors)[0].color).toBe(colors.muted)
    expect(volumeParts({ buy: 1, sell: 3, count: 4 }, 'buys', true, colors)[0].color).toBe(colors.buy)
    expect(volumeParts({ buy: 1, sell: 3, count: 4 }, 'split', true, colors).map((part) => part.color)).toEqual([
      colors.buy,
      colors.sell,
    ])
  })

  it('画出来的量柱跟着模式走：总量是一根灰柱，高度是买卖之和；笔数的高度是笔数', () => {
    const volume = [{ x: 10, width: 8, buy: 2, sell: 1, count: 6 }]
    const total = recorder()
    drawOverlay(total.g, { ...base, volume, volumeMode: 'total' })
    const bars = total.rects.filter((rect) => rect.fill === colors.muted)
    expect(bars).toHaveLength(1)
    expect(total.rects.some((rect) => rect.fill === colors.buy || rect.fill === colors.sell)).toBe(false)
    const ticks = recorder()
    drawOverlay(ticks.g, { ...base, volume, volumeMode: 'ticks', volumeByDelta: true })
    // 只有一根柱时它就是最高的；按 delta 着色：买多于卖是买色。
    expect(ticks.rects.filter((rect) => rect.fill === colors.buy)).toHaveLength(1)
    expect(ticks.rects.some((rect) => rect.fill === colors.muted && rect.y < 200)).toBe(false)
  })

  it('CVD 条：画一条阶梯折线、左上角标最新读数；不开就没有', () => {
    const cvd = {
      base: 0,
      points: [
        { time: 2_000, value: 5 },
        { time: 4_000, value: 3 },
      ],
    }
    const on = recorder()
    drawOverlay(on.g, { ...base, cvd })
    const line = on.strokes.find((stroke) => stroke.color === colors.text)!
    // 起点、两桶各两个拐点、最后拉到右边：共 6 个点。
    expect(line.points).toHaveLength(6)
    expect(line.points[1][0]).toBe(80)
    expect(on.texts.some((text) => text.text === 'CVD +3')).toBe(true)
    const off = recorder()
    drawOverlay(off.g, base)
    expect(off.texts.some((text) => text.text.startsWith('CVD'))).toBe(false)
  })

  it('CVD 读数缩写大数、带符号', () => {
    expect(formatCvd(12)).toBe('+12')
    expect(formatCvd(-1_500)).toBe('-1.5K')
    expect(formatCvd(0)).toBe('0')
  })
})

describe('浅色主题：热力区是深色岛，岛里的线与字和外面的坐标轴分开配色（#2734）', () => {
  // Paper 的 token（@katana-ui/tokens 的 tokens.json，paper 列）：正文 ink-100 #17160f、次要 ink-300 #6a655a、十字线 ink-200 #3f3b33、
  // 线 line-100 #d3cfc5、地面 bg-100 #e8e5dd；深色岛 lcd-fg #ede6d6 压在 lcd-bg #1e1d19 上。热力区的底是色板最冷那档（默认「柔和」#18272e）。
  const outer = {
    text: '#17160f',
    muted: '#6a655a',
    grid: '#d3cfc5',
    now: '#6a655a',
    crosshair: '#3f3b33',
    background: '#e8e5dd',
  }
  const island = plotColors(outer, { fg: '#ede6d6', bg: '#1e1d19' })
  const paper: HeatmapColors = { ...colors, ...outer, axis: '#e8e5dd', light: true, plot: island }
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi! + 0.05) / (lo! + 0.05)
  }

  it('每套色板铺的热力底都是深色岛：岛里的字 ≥ 4.5:1、十字线与「现在」线 ≥ 3:1（Codex P2：分叉「橙 → 暗 → 蓝 → 绿」第 0 档是亮橙）', () => {
    for (const palette of PALETTES) {
      const ground = heatBackground(paper, palette.stops)
      expect(contrast(island.text, ground), `${palette.id} ${ground}`).toBeGreaterThanOrEqual(4.5)
      for (const line of [island.crosshair, island.now])
        expect(contrast(line, ground), `${palette.id} ${ground} ${line}`).toBeGreaterThanOrEqual(3)
    }
    // 深色主题不铺色板，用面板底。
    // 深色主题铺的是热力区自己那套的底（没有深色岛时就是面板底的不透明色）。
    expect(heatBackground({ ...paper, light: false, plot: plotColors(outer, null) }, PALETTES[0]!.stops)).toBe(
      outer.background,
    )
  })

  it('深色主题：岛里岛外同一套颜色', () => {
    expect(plotColors(outer, null)).toEqual(outer)
  })

  it('浅色主题：岛里的字、最新价线、十字线、「现在」线在深色热力底上看得清（字 ≥ 4.5:1，线 ≥ 3:1）；外面的正文色在那里看不清', () => {
    expect(contrast(island.text, '#18272e')).toBeGreaterThanOrEqual(4.5)
    for (const line of [island.crosshair, island.now, island.muted])
      expect(contrast(line, '#18272e'), line).toBeGreaterThanOrEqual(3)
    expect(contrast(outer.text, '#18272e')).toBeLessThan(1.5)
    // GPU 层（three.js）不认 rgba / color-mix：岛里的颜色都是不透明的 #rrggbb。
    for (const value of Object.values(island)) expect(value).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('最新价线、十字线、「现在」线、CVD 用岛里的颜色；价格轴上的标签与读数仍用外面的颜色', () => {
    const { g, strokes, rects, texts } = recorder()
    drawOverlay(g, {
      ...base,
      colors: paper,
      lastPrice: 52.2,
      now: 5_000,
      crosshair: { x: 200, y: 110 },
      cvd: {
        base: 0,
        points: [
          { time: 2_000, value: 5 },
          { time: 6_000, value: -3 },
        ],
      },
    })
    expect(strokes.some((stroke) => stroke.dashed && stroke.color === island.text)).toBe(true)
    expect(strokes.some((stroke) => stroke.dashed && stroke.color === island.crosshair)).toBe(true)
    expect(strokes.some((stroke) => !stroke.dashed && stroke.color === island.text)).toBe(true)
    expect(rects.some((rect) => rect.fill === island.now && rect.x < 400 && rect.h === 200)).toBe(true)
    // 岛里不出现外面的深色正文色、十字线色画的线。
    expect(strokes.some((stroke) => stroke.color === outer.text || stroke.color === outer.crosshair)).toBe(false)
    // 价格轴（x ≥ 400）上最新价标签的底是外面的正文色，十字线读数的底是外面的十字线色。
    expect(rects.some((rect) => rect.fill === outer.text && rect.x >= 400)).toBe(true)
    expect(rects.some((rect) => rect.fill === outer.crosshair && rect.x >= 400)).toBe(true)
    expect(texts.some((text) => text.text.startsWith('CVD') && text.fill === island.muted)).toBe(true)
  })
})
