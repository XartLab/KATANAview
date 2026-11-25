// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import {
  ALL_PRICES_COLUMN_IDS,
  allPricesPalette,
  drawAllPrices,
  layoutPriceColumns,
  maxOffset,
  type AllPricesPalette,
} from './all-prices-draw'
import { deltaOf, highlights, type PriceRow } from './all-prices-model'

function recorder() {
  const rects: { x: number; y: number; w: number; h: number; fill: string }[] = []
  const texts: { text: string; x: number; y: number; align: string; fill: string; font: string }[] = []
  const g = {
    fillStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle) })
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, align: this.textAlign, fill: String(this.fillStyle), font: this.font })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts }
}

const palette: AllPricesPalette = {
  text: '#fff',
  muted: '#888',
  poc: '#f60',
  up: '#0f0',
  down: '#f00',
  scroll: '#444',
  altRow: null,
}
const row = (price: number, volume: number, trades: number, bid: number, ask: number): PriceRow => ({
  bucket: price,
  price,
  volume,
  trades,
  bid,
  ask,
  delta: deltaOf(bid, ask),
})
const columns = layoutPriceColumns(
  ALL_PRICES_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
  600,
)
const base = {
  width: 600,
  height: 60,
  rowHeight: 20,
  palette,
  font: '12px sans-serif',
  decimals: 1,
  size: AUTO_SIZE,
  offset: 0,
}

describe('All Prices 的画法', () => {
  const rows = [row(102, 5, 9, 1, 4), row(101, 12, 3, 9, 3), row(100, 6, 2, 3, 3)]

  it('三种高亮：成交量、笔数的最大值用 POC 色加粗；Bid、Ask 大的亮小的暗；Delta 正的最大绿、负的最大红', () => {
    const { g, texts } = recorder()
    drawAllPrices(g, rows, columns, highlights(rows), base)
    const at = (text: string, y: number) => texts.find((item) => item.text === text && item.y === y)!
    expect(at('12.00', 30)).toMatchObject({ fill: '#f60', font: '600 12px sans-serif' })
    expect(at('5.00', 10)).toMatchObject({ fill: '#fff', font: '12px sans-serif' })
    expect(at('9', 10)).toMatchObject({ fill: '#f60', font: '600 12px sans-serif' })
    // 第一行 Bid 1 < Ask 4：Bid 暗、Ask 亮；第三行一样大都亮。
    expect(at('1.00', 10).fill).toBe('#888')
    expect(at('4.00', 10).fill).toBe('#fff')
    expect(texts.filter((item) => item.text === '3.00' && item.y === 50).map((item) => item.fill)).toEqual([
      '#fff',
      '#fff',
    ])
    expect(at('+3.00', 10)).toMatchObject({ fill: '#0f0', font: '600 12px sans-serif' })
    expect(at('-6.00', 30)).toMatchObject({ fill: '#f00', font: '600 12px sans-serif' })
    expect(at('0', 50)).toMatchObject({ fill: '#fff', font: '12px sans-serif' })
  })

  it('Bid、Ask 只差浮点尾巴时算一样大，两边都亮', () => {
    const { g, texts } = recorder()
    const even = [row(100, 0.6, 3, 0.1 + 0.2, 0.3)]
    drawAllPrices(g, even, columns, highlights(even), base)
    expect(texts.filter((item) => item.text === '0.300').map((item) => item.fill)).toEqual(['#fff', '#fff'])
    expect(texts.find((item) => item.x === 592)).toMatchObject({ text: '0', fill: '#fff' })
  })

  it('价格靠左，其余靠右；列按列宽铺满', () => {
    const { g, texts } = recorder()
    drawAllPrices(g, rows, columns, highlights(rows), base)
    expect(texts.find((item) => item.text === '102.0')).toMatchObject({ x: 8, align: 'left' })
    expect(texts.find((item) => item.text === '-6.00')).toMatchObject({ x: 592, align: 'right' })
  })

  it('从 offset 那一行画起；隔行底纹跟着表的行号走', () => {
    const { g, texts, rects } = recorder()
    drawAllPrices(g, rows, columns, highlights(rows), {
      ...base,
      height: 40,
      offset: 1,
      palette: { ...palette, altRow: '#222' },
    })
    expect(texts.filter((item) => item.align === 'left').map((item) => item.text)).toEqual(['101.0', '100.0'])
    expect(rects.filter((item) => item.fill === '#222').map((item) => item.y)).toEqual([0])
  })

  it('行比画布多时右边画滚动位置，翻到底时贴底；放得下就不画', () => {
    const { g, rects } = recorder()
    drawAllPrices(g, rows, columns, highlights(rows), { ...base, height: 40, offset: maxOffset(3, 40, 20) })
    const bars = rects.filter((item) => item.fill === '#444')
    expect(bars).toHaveLength(1)
    expect(bars[0]).toMatchObject({ x: 595, w: 3 })
    // 两行可见、三行在表里：条长是高度的 2/3，翻到底时下沿贴着画布底。
    expect(bars[0].h).toBeCloseTo((40 * 2) / 3)
    expect(bars[0].y + bars[0].h).toBeCloseTo(40)
    const fits = recorder()
    drawAllPrices(fits.g, rows, columns, highlights(rows), base)
    expect(fits.rects.filter((item) => item.fill === '#444')).toEqual([])
  })

  it('配色：主题的字色、POC 色、涨跌色；设置了隔行色才画隔行', () => {
    const read = (name: string) => `[${name}]`
    expect(allPricesPalette(read, '')).toEqual({
      text: '[--ink-100]',
      muted: '[--ink-300]',
      poc: '[--poc]',
      up: '[--pnl-up]',
      down: '[--pnl-down]',
      scroll: '[--ink-400]',
      altRow: null,
    })
    expect(allPricesPalette(read, '#1a1a1a').altRow).toBe('#1a1a1a')
  })
})

describe('All Prices 的 Delta 符号（#1673）', () => {
  it('正数带 +，负数带 -，0 不带符号', () => {
    const rows = [row(102, 5, 9, 1, 4), row(101, 12, 3, 9, 3), row(100, 6, 2, 3, 3)]
    const { g, texts } = recorder()
    drawAllPrices(g, rows, columns, highlights(rows), base)
    const delta = texts.filter((item) => item.x === 592).map((item) => item.text)
    expect(delta).toEqual(['+3.00', '-6.00', '0'])
  })
})
