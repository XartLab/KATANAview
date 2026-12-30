// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DOM_COLUMN_IDS, LAST_MARK_WIDTH, drawDom, layoutDomColumns, rampColor, type DomPalette } from './dom-draw'
import type { DomRow } from '../kit/market/dom-model'

/** 记下画了什么的假画布：只记矩形和文字。 */
function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string; alpha: number }[] = []
  const texts: {
    text: string
    x: number
    y: number
    align: string
    fill: string
    font: string
    alpha: number
    maxWidth?: number
  }[] = []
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
      // 整面铺底色那一笔算清屏，不计进矩形（画布不透明）。
      if (this.fillStyle === '#141311' && x === 0 && y === 0 && w === 600) return
      rects.push({ x, y, w, h, fill: String(this.fillStyle), alpha: this.globalAlpha })
    },
    // 每个字 7 像素宽。
    measureText(text: string) {
      return { width: text.length * 7 }
    },
    strokeRect() {},
    strokeText() {},
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      texts.push({
        text,
        x,
        y,
        align: this.textAlign,
        fill: String(this.fillStyle),
        font: this.font,
        alpha: this.globalAlpha,
        maxWidth,
      })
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
  volume: null,
  delta: null,
  last: null,
  change: null,
  combined: null,
  inside: null,
  above: null,
  below: null,
  best: false,
  bidLevel: patch.bid ?? null,
  askLevel: patch.ask ?? null,
  ...patch,
})

describe('DOM 画法', () => {
  // 默认显示的六列（OpenMarket 那六列）；ATAS 多出来的三列默认隐藏，下面单独测。
  const columns = layoutDomColumns(
    DOM_COLUMN_IDS.slice(0, 6).map((id) => ({ id, visible: true, width: 100 })),
    600,
  )
  const extra = layoutDomColumns(
    (['price', 'volume', 'last', 'changes'] as const).map((id) => ({ id, visible: true, width: 100 })),
    400,
  )
  const base = { height: 40, rowHeight: 20, palette, sensitivity: 50, decimals: 0, font: '12px sans-serif' }

  it('窄价格格只留仓位框，宽格同时标数量', () => {
    for (const width of [80, 240]) {
      const { g, texts } = recorder()
      const cols = layoutDomColumns([{ id: 'price', visible: true, width }], width)
      drawDom(g, [row(8735, { best: true })], cols, {
        ...base,
        width,
        position: { qty: 0.001, avg: 87350, tick: 10, step: 1, size: 1, inverse: false, label: '多 0.001' },
      })
      expect(texts.some((t) => t.text === '87350')).toBe(true)
      expect(texts.some((t) => t.text === '多 0.001')).toBe(width === 240)
    }
  })

  it('三列报价外对齐，压力线用同一份可见挂单的比例，买一价居中', () => {
    const narrow = layoutDomColumns(
      ['bids', 'price', 'asks'].map((id) => ({ id, visible: true, width: 100 })),
      330,
    )
    const { g, texts, rects } = recorder()
    drawDom(g, [row(11, { ask: 4 }), row(10, { bid: 6, best: true })], narrow, {
      ...base,
      width: 330,
      edgeAmounts: true,
      pressureShare: 0.6,
    })
    expect(texts.find((t) => t.text === '6.00')).toMatchObject({ align: 'left' })
    expect(texts.find((t) => t.text === '4.00')).toMatchObject({ align: 'right' })
    expect(texts.find((t) => t.text === '100')).toMatchObject({ align: 'center', x: 165 })
    expect(rects.slice(-2).map((r) => [r.x, r.w])).toEqual([
      [0, 198],
      [198, 132],
    ])
  })
  it('画出按方向淡出的最近成交、双分布、侦测标记、累计 Delta 和挂撤量', () => {
    const cols = layoutDomColumns(
      ['recent', 'session', 'signals', 'delta', 'total', 'bidChanges', 'askChanges'].map((id) => ({
        id,
        visible: true,
        width: 100,
      })),
      700,
    )
    const { g, texts, rects } = recorder()
    drawDom(g, [row(10, { total: 15 })], cols, {
      ...base,
      width: 700,
      runningDelta: true,
      signalRows: new Map([
        [
          10,
          {
            recent: 2,
            recentSide: 'buy',
            recentSplit: true,
            recentAlpha: 0.25,
            session: 5,
            priorSession: 10,
            label: '◆↻',
            cvd: -3,
            bidChanges: 1,
            askChanges: -1,
          },
        ],
      ]),
    })
    expect(texts[0]).toMatchObject({ text: '2.00', fill: palette.buys, alpha: 0.25 })
    expect(texts.map((t) => t.text)).toEqual(['2.00', '5.00', '◆↻', '−3.00', '15.00', '+1.00', '−1.00'])
    expect(rects.filter((r) => r.x === 100).map((r) => [r.alpha, r.w])).toEqual([
      [0.1, 100],
      [0.2, 50],
    ])
  })

  it('长挂单量不越界，合列成交的两侧各留间距', () => {
    const { g, texts } = recorder()
    const pair = layoutDomColumns(
      [
        { id: 'bids', width: 100, visible: true },
        { id: 'buys', width: 200, visible: true },
      ],
      240,
    )
    const value = 123456789012
    drawDom(g, [row(10, { bid: value, buys: value, sells: value })], pair, {
      ...base,
      width: 240,
      pairTrades: true,
      format: { digits: 2, abbreviate: false },
    })
    expect(texts.map((t) => [t.x, t.align, t.maxWidth])).toEqual([
      [72, 'right', 64],
      [157, 'right', 74],
      [163, 'left', 74],
    ])
  })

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

  it('累计模式：条长按累计值，热度色仍按这一档自己的量（最大的单档量是色阶顶端）', () => {
    const { g, rects } = recorder()
    // 卖单累计 100、130、150，每档自己的量 100、30、20：最长的条（150）颜色不是顶端，最大的单档（100）才是。
    drawDom(
      g,
      [
        row(2, { ask: 150, askLevel: 20 }),
        row(1, { ask: 130, askLevel: 30 }),
        row(0, { ask: 100, askLevel: 100, best: true }),
      ],
      columns,
      { width: 600, height: 60, rowHeight: 20, palette, sensitivity: 50, decimals: 0, font: '12px sans-serif' },
    )
    const asks = rects.filter((rect) => rect.x >= 400 && rect.x < 500)
    expect(asks.map((rect) => rect.w)).toEqual([100, (130 / 150) * 100, (100 / 150) * 100])
    expect(asks[2]!.fill).toBe(rampColor(palette.askRamp, 1))
    expect(asks[0]!.fill).not.toBe(rampColor(palette.askRamp, 1))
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

  it('成交量列是主动买 + 主动卖，条按成交量列最大的那档；最新成交按方向着色加粗；挂单增减带正负号、撤单是卖色', () => {
    const { g, rects, texts } = recorder()
    drawDom(
      g,
      [
        row(1, { volume: 6, last: { amount: 0.5, side: 'sell' }, change: -3 }),
        row(0, { volume: 3, change: 2, best: true }),
      ],
      extra,
      { ...base, width: 400 },
    )
    const volume = rects.filter((rect) => rect.x === 100 && rect.alpha === 0.2)
    expect(volume.map((rect) => rect.w)).toEqual([100, 50])
    const last = texts.find((item) => item.text === '0.50')!
    expect([last.fill, last.font]).toEqual([palette.sells, '600 12px sans-serif'])
    expect(texts.find((item) => item.text === '−3.00')!.fill).toBe(palette.sells)
    expect(texts.find((item) => item.text === '+2.00')!.fill).toBe(palette.buys)
  })

  it('增减与成交列：左半格写净增减（带正负号、撤单是卖色），右半格写成交量', () => {
    const laid = layoutDomColumns([{ id: 'combined', visible: true, width: 100 }], 200)
    const { g, texts } = recorder()
    drawDom(
      g,
      [row(1, { combined: { change: -1, traded: 5 } }), row(0, { combined: { change: 2, traded: null }, best: true })],
      laid,
      { ...base, width: 200 },
    )
    const cancelled = texts.find((item) => item.text === '−1.00')!
    expect([cancelled.x, cancelled.fill]).toEqual([50, palette.sells])
    const traded = texts.find((item) => item.text === '5.00')!
    expect([traded.x, traded.fill]).toEqual([150, palette.text])
    expect(texts.find((item) => item.text === '+2.00')!.fill).toBe(palette.buys)
  })

  it('成交列只画直方时不写数字，只写数字时不画条；笔数不带小数', () => {
    const bar = recorder()
    drawDom(bar.g, [row(0, { buys: 4, best: true })], columns, { ...base, width: 600, flowDisplay: 'bar' })
    expect(bar.rects.some((rect) => rect.fill === palette.buys)).toBe(true)
    expect(bar.texts.some((item) => item.text === '4.00')).toBe(false)
    const number = recorder()
    drawDom(number.g, [row(0, { buys: 4, best: true })], columns, {
      ...base,
      width: 600,
      flowDisplay: 'number',
      flow: 'count',
    })
    expect(number.rects.some((rect) => rect.fill === palette.buys)).toBe(false)
    expect(number.texts.some((item) => item.text === '4')).toBe(true)
  })

  it('中心线画在中间那一行的上沿；不开不画', () => {
    const on = recorder()
    drawDom(on.g, [row(1, {}), row(0, { best: true })], columns, {
      ...base,
      width: 600,
      center: { row: 1, width: 1, color: '' },
    })
    expect(on.rects.filter((rect) => rect.fill === palette.muted).map((rect) => [rect.y, rect.h])).toEqual([[20, 1]])
    const thick = recorder()
    drawDom(thick.g, [row(1, {}), row(0, { best: true })], columns, {
      ...base,
      width: 600,
      center: { row: 1, width: 3, color: '#123456' },
    })
    expect(thick.rects.filter((rect) => rect.fill === '#123456').map((rect) => [rect.y, rect.h])).toEqual([[19, 3]])
    const off = recorder()
    drawDom(off.g, [row(1, {}), row(0, { best: true })], columns, { ...base, width: 600 })
    expect(off.rects.some((rect) => rect.fill === palette.muted)).toBe(false)
  })

  it('色阶插值', () => {
    expect(rampColor(['#000000', '#ffffff'], 0.5)).toBe('rgba(128, 128, 128, 1)')
    expect(rampColor(['#000000', '#ff0000', '#ffffff'], 0.25, 0.8)).toBe('rgba(128, 0, 0, 0.8)')
  })

  it('价格列：最新成交那一档左边画一条按买卖着色的竖条，别的行没有（#738）', () => {
    const { g, rects } = recorder()
    const price = layoutDomColumns([{ id: 'price', visible: true, width: 100 }], 100)
    drawDom(g, [row(2, { last: { amount: 1, side: 'sell' } }), row(1, {})], price, { ...base, width: 100 })
    const marks = rects.filter((rect) => rect.x === 1 && rect.w === LAST_MARK_WIDTH)
    expect(marks).toEqual([{ x: 1, y: 1, w: LAST_MARK_WIDTH, h: 18, fill: palette.sells, alpha: 1 }])
  })
})
