// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DOM_COLUMN_IDS, drawDom, layoutDomColumns, rampColor, type DomPalette } from './dom-draw'
import type { DomRow } from './dom-model'

/** 记下画了什么的假画布：只记矩形和文字。 */
function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string; alpha: number }[] = []
  const texts: { text: string; x: number; y: number; align: string; fill: string; font: string }[] = []
  const g = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle), alpha: this.globalAlpha })
    },
    // 每个字 7 像素宽。
    measureText(text: string) {
      return { width: text.length * 7 }
    },
    strokeText() {},
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, align: this.textAlign, fill: String(this.fillStyle), font: this.font })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts }
}

const palette: DomPalette = {
  text: '#ffffff',
  price: '#cccccc',
  muted: '#8f887a',
  background: '#141311',
  bestLine: '#bbbbbb',
  buys: '#5bd36b',
  sells: '#ff5a5a',
  bidRamp: ['#000010', '#0000ff'],
  askRamp: ['#100000', '#ff0000'],
  barAlpha: 1,
}

const row = (index: number, patch: Partial<DomRow>): DomRow => ({
  index,
  price: index * 10,
  bid: null,
  ask: null,
  buys: null,
  sells: null,
  delta: null,
  best: false,
  ...patch,
})

describe('DOM 画法', () => {
  const columns = layoutDomColumns(
    DOM_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
    600,
  )

  it('六列按宽度比例铺满；隐藏的列不占地方', () => {
    expect(columns.map((column) => [column.id, column.x, column.width])).toEqual([
      ['bids', 0, 100],
      ['buys', 100, 100],
      ['price', 200, 100],
      ['sells', 300, 100],
      ['asks', 400, 100],
      ['delta', 500, 100],
    ])
    const narrow = layoutDomColumns(
      [
        { id: 'bids', visible: true, width: 100 },
        { id: 'delta', visible: false, width: 100 },
        { id: 'price', visible: true, width: 300 },
      ],
      400,
    )
    expect(narrow.map((column) => [column.id, column.width])).toEqual([
      ['bids', 100],
      ['price', 300],
    ])
  })

  it('卖单的条贴着卖单列左边往右长，买单的条贴着买单列右边往左长；最大的那档占满一列', () => {
    const { g, rects } = recorder()
    drawDom(g, [row(2, { ask: 50 }), row(1, { ask: 100 }), row(0, { bid: 25, best: true })], columns, {
      width: 600,
      height: 60,
      rowHeight: 20,
      palette,
      sensitivity: 50,
      decimals: 0,
      font: '12px sans-serif',
    })
    const asks = rects.filter((rect) => rect.x >= 400 && rect.x < 500)
    expect(asks.map((rect) => [rect.x, rect.w])).toEqual([
      [400, 50],
      [400, 100],
    ])
    const bid = rects.find((rect) => rect.x < 100)!
    expect([bid.x, bid.w]).toEqual([75, 25])
    // 热力：最大的一档用色阶顶端的颜色。
    expect(asks[1].fill).toBe(rampColor(palette.askRamp, 1))
  })

  it('主动买的底条从左往右、主动卖从右往左，20% 不透明度；没数时写「-」', () => {
    const { g, rects, texts } = recorder()
    drawDom(g, [row(1, { buys: 4, sells: 2, delta: 1 / 3 }), row(0, { best: true })], columns, {
      width: 600,
      height: 40,
      rowHeight: 20,
      palette,
      sensitivity: 50,
      decimals: 0,
      font: '12px sans-serif',
    })
    const buys = rects.find((rect) => rect.fill === palette.buys)!
    const sells = rects.find((rect) => rect.fill === palette.sells)!
    expect([buys.x, buys.w, buys.alpha]).toEqual([100, 100, 0.2])
    expect([sells.x, sells.w, sells.alpha]).toEqual([350, 50, 0.2])
    expect(texts.filter((item) => item.text === '-').length).toBe(3)
    expect(texts.find((item) => item.text === '+33%')!.fill).toBe(palette.buys)
  })

  it('买一那行价格加粗放大，上下各一条线', () => {
    const { g, rects, texts } = recorder()
    drawDom(g, [row(1, {}), row(0, { best: true })], columns, {
      width: 600,
      height: 40,
      rowHeight: 20,
      palette,
      sensitivity: 50,
      decimals: 0,
      font: '12px sans-serif',
    })
    const price = texts.find((item) => item.text === '0')!
    expect(price.font).toBe('600 14px sans-serif')
    expect(texts.find((item) => item.text === '10')!.font).toBe('12px sans-serif')
    const lines = rects.filter((rect) => rect.fill === palette.bestLine)
    expect(lines.map((rect) => [rect.y, rect.w, rect.h])).toEqual([
      [20, 600, 1],
      [39, 600, 1],
    ])
  })

  it('色阶插值', () => {
    expect(rampColor(['#000000', '#ffffff'], 0.5)).toBe('rgba(128, 128, 128, 1)')
    expect(rampColor(['#000000', '#ff0000', '#ffffff'], 0.25, 0.8)).toBe('rgba(128, 0, 0, 0.8)')
  })
})
