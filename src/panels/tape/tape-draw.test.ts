import { describe, expect, it } from 'vitest'
import type { Trade } from '@katanaview/chart'
import { TAPE_COLUMN_IDS, drawTape, layoutTapeColumns, type TapePalette } from './tape-draw'

function recorder() {
  const rects: { x: number; y: number; w: number; fill: string }[] = []
  const texts: { text: string; x: number; y: number; align: string; fill: string; font: string }[] = []
  const g = {
    fillStyle: '', font: '', textAlign: 'left', textBaseline: 'alphabetic',
    clearRect() {},
    fillRect(x: number, y: number, w: number) { rects.push({ x, y, w, fill: String(this.fillStyle) }) },
    fillText(text: string, x: number, y: number) { texts.push({ text, x, y, align: this.textAlign, fill: String(this.fillStyle), font: this.font }) },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts }
}

const palette: TapePalette = { text: '#fff', muted: '#888', buy: '#0f0', sell: '#f00', neutral: '#ccc' }
const trade = (id: string, price: number, amount: number, side: Trade['side']): Trade => ({ id, time: 0, price, amount, side })

describe('Tape 画法', () => {
  const columns = layoutTapeColumns(TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })), 400)

  it('最新的一笔在最上面；价格按方向上色；大单的价格与数量加粗', () => {
    const { g, texts } = recorder()
    drawTape(g, [trade('a', 100, 10, 'buy'), trade('b', 99, 1, 'sell')], columns,
      { width: 400, height: 40, rowHeight: 20, palette, units: 'base', decimals: 1, average: 150, max: 1000, font: '12px sans-serif' })
    const prices = texts.filter((item) => item.text === '100.0' || item.text === '99.0')
    expect(prices.map((item) => [item.text, item.y, item.fill, item.font])).toEqual([
      ['100.0', 10, '#0f0', '600 12px sans-serif'],
      ['99.0', 30, '#f00', '12px sans-serif'],
    ])
    expect(texts.find((item) => item.text === '10.00')!.font).toBe('600 12px sans-serif')
  })

  it('强度条贴着最左边，长短按金额相对最大的一笔，颜色跟方向；再小也看得见', () => {
    const { g, rects } = recorder()
    drawTape(g, [trade('a', 100, 10, 'buy'), trade('b', 100, 0.001, 'sell')], columns,
      { width: 400, height: 40, rowHeight: 20, palette, units: 'base', decimals: 1, average: 0, max: 1000, font: '12px sans-serif' })
    expect(rects.map((rect) => [rect.x, rect.w, rect.fill])).toEqual([[2, 96, '#0f0'], [2, 2, '#f00']])
  })

  it('只画放得下的行', () => {
    const { g, texts } = recorder()
    const many = Array.from({ length: 50 }, (_, index) => trade(String(index), 100, 1, 'buy'))
    drawTape(g, many, columns, { width: 400, height: 60, rowHeight: 20, palette, units: 'base', decimals: 0, average: 0, max: 100, font: '12px sans-serif' })
    expect(texts.filter((item) => item.align === 'left').length).toBe(3)
  })
})
