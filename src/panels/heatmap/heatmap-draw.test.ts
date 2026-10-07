import { describe, expect, it } from 'vitest'
import { TIME_AXIS_HEIGHT, drawOverlay, formatTime, priceAxisWidth, priceTickEvery, timeTickEvery, type OverlayInput } from './heatmap-draw'
import type { HeatmapColors } from './heatmap-view'

/** 记下画了什么的假画布：矩形、文字、线段（按描边时的颜色与虚线）。 */
function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string }[] = []
  const texts: { text: string; x: number; y: number; fill: string }[] = []
  const strokes: { color: string; width: number; dashed: boolean; points: [number, number][] }[] = []
  let path: [number, number][] = []
  let dash: number[] = []
  const g = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    clearRect() { rects.length = 0; texts.length = 0; strokes.length = 0 },
    save() {}, restore() {}, clip() {}, rect() {},
    beginPath() { path = [] },
    moveTo(x: number, y: number) { path.push([x, y]) },
    lineTo(x: number, y: number) { path.push([x, y]) },
    stroke() { strokes.push({ color: String(this.strokeStyle), width: this.lineWidth, dashed: dash.length > 0, points: [...path] }) },
    setLineDash(next: number[]) { dash = next },
    fillRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h, fill: String(this.fillStyle) }) },
    fillText(text: string, x: number, y: number) { texts.push({ text, x, y, fill: String(this.fillStyle) }) },
    measureText(text: string) { return { width: text.length * 6 } },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts, strokes }
}

const colors: HeatmapColors = {
  background: '#101010', axis: '#111111', text: '#eeeeee', muted: '#888888', grid: '#222222', ask: '#ff0000', bid: '#00ff00',
  buy: '#00aa00', sell: '#aa0000', now: '#ffcc00', crosshair: '#cccccc', outline: '#000000', labelText: '#000001',
}

// 400 × 200 的画面：时间 [0, 10000]，档 [100, 110)（每档 20 像素），一档 0.5 元。
const base: OverlayInput = {
  width: 470, height: 200 + TIME_AXIS_HEIGHT, plotWidth: 400, plotHeight: 200,
  window: { left: 0, right: 10_000, bottom: 99.5, top: 109.5 }, levelPrice: 0.5, decimals: 1, colors, font: '11px sans-serif',
  now: null, quotes: null, extendTo: 400, depth: null, volume: null, crosshair: null,
}

describe('热力图的文字层', () => {
  it('价格刻度隔得够开：每档 40 像素时每档一个，每档 4 像素时 10 档一个', () => {
    expect(priceTickEvery(40)).toBe(1)
    expect(priceTickEvery(10)).toBe(5)
    expect(priceTickEvery(4)).toBe(10)
  })

  it('时间刻度隔得够开；不到一秒一格时带毫秒', () => {
    expect(timeTickEvery(120_000 / 655)).toBe(30_000)
    expect(timeTickEvery(1)).toBe(100)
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

  it('买一卖一：彩线底下先垫一道深色描边；最后一段之后虚线延伸到右边；价格轴上红底、绿底标签', () => {
    const { g, strokes, rects, texts } = recorder()
    drawOverlay(g, { ...base, quotes: [{ x0: 0, x1: 100, bid: 103, ask: 104 }, { x0: 100, x1: 300, bid: 104, ask: 105 }] })
    const ask = strokes.filter((stroke) => stroke.color === colors.ask)
    expect(ask.map((stroke) => stroke.dashed)).toEqual([false, true])
    const outline = strokes.findIndex((stroke) => stroke.color === colors.outline)
    expect(outline).toBeLessThan(strokes.findIndex((stroke) => stroke.color === colors.bid || stroke.color === colors.ask))
    expect(ask[1].points).toEqual([[300, 90.5], [400, 90.5]])
    expect(rects.some((rect) => rect.fill === colors.ask && rect.x === 401)).toBe(true)
    expect(rects.some((rect) => rect.fill === colors.bid && rect.x === 401)).toBe(true)
    expect(texts.some((text) => text.text === '52.5' && text.fill === colors.labelText)).toBe(true)
  })

  it('「现在」线、盘口条（最大的最长）、成交量（买卖分开）', () => {
    const { g, strokes, rects } = recorder()
    drawOverlay(g, {
      ...base, now: 8_500,
      depth: [{ level: 105, amount: 10, side: 'ask' }, { level: 103, amount: 5, side: 'bid' }],
      volume: [{ x: 10, width: 4, buy: 2, sell: 1 }],
    })
    expect(strokes.find((stroke) => stroke.color === colors.now)!.points[0][0]).toBe(340.5)
    const ask = rects.find((rect) => rect.fill === colors.ask && rect.y < 200)!
    const bid = rects.find((rect) => rect.fill === colors.bid && rect.y < 200)!
    expect(ask.x + ask.w).toBe(400)
    expect(ask.w).toBe(2 * bid.w)
    const buy = rects.find((rect) => rect.fill === colors.buy)!
    const sell = rects.find((rect) => rect.fill === colors.sell)!
    expect(buy.h).toBe(2 * sell.h)
    expect(sell.x).toBeGreaterThan(buy.x)
  })

  it('十字线：虚线，价格轴与时间轴上各一个读数（时间到毫秒），没有提示框', () => {
    const { g, strokes, texts } = recorder()
    drawOverlay(g, { ...base, crosshair: { x: 200, y: 110 } })
    expect(strokes.some((stroke) => stroke.color === colors.crosshair && stroke.dashed)).toBe(true)
    expect(texts.some((text) => text.text === '52.0' && text.fill === colors.axis)).toBe(true)
    expect(texts.some((text) => text.text === formatTime(5_000, true))).toBe(true)
    // 光标在坐标轴区：不画十字线。
    const off = recorder()
    drawOverlay(off.g, { ...base, crosshair: { x: 450, y: 110 } })
    expect(off.strokes.some((stroke) => stroke.color === colors.crosshair)).toBe(false)
  })
})
