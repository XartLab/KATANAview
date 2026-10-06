import { describe, expect, it } from 'vitest'
import type { Trade } from '@katanaview/chart'
import { AUTO_SIZE } from './tape-model'
import { TAPE_COLUMN_IDS, drawTape, layoutTapeColumns, tapePalette, type TapeDrawOptions, type TapePalette } from './tape-draw'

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

const palette: TapePalette = { text: '#fff', muted: '#888', buy: '#0f0', sell: '#f00', neutral: '#ccc', altRow: null }
const base = { units: 'base', size: AUTO_SIZE, milliseconds: false, font: '12px sans-serif' } as const
const trade = (id: string, price: number, amount: number, side: Trade['side']): Trade => ({ id, time: 0, price, amount, side })

describe('Tape 画法', () => {
  const columns = layoutTapeColumns(TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })), 400)

  it('最新的一笔在最上面；价格按方向上色；大单的价格与数量加粗', () => {
    const { g, texts } = recorder()
    drawTape(g, [trade('a', 100, 10, 'buy'), trade('b', 99, 1, 'sell')], columns,
      { ...base, width: 400, height: 40, rowHeight: 20, palette, decimals: 1, average: 150, max: 1000 })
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
      { ...base, width: 400, height: 40, rowHeight: 20, palette, decimals: 1, average: 0, max: 1000 })
    expect(rects.map((rect) => [rect.x, rect.w, rect.fill])).toEqual([[2, 96, '#0f0'], [2, 2, '#f00']])
  })

  it('只画放得下的行', () => {
    const { g, texts } = recorder()
    const many = Array.from({ length: 50 }, (_, index) => trade(String(index), 100, 1, 'buy'))
    drawTape(g, many, columns, { ...base, width: 400, height: 60, rowHeight: 20, palette, decimals: 0, average: 0, max: 100 })
    expect(texts.filter((item) => item.align === 'left').length).toBe(3)
  })

  it('设了隔行底色时偶数行（第 2、4 行）整行铺底，没设不铺', () => {
    const many = Array.from({ length: 4 }, (_, index) => trade(String(index), 100, 1, 'buy'))
    const options: TapeDrawOptions = { ...base, width: 400, height: 80, rowHeight: 20, palette: { ...palette, altRow: '#222' }, decimals: 0, average: 0, max: 0 }
    const striped = recorder()
    drawTape(striped.g, many, columns, options)
    expect(striped.rects.filter((rect) => rect.fill === '#222').map((rect) => [rect.y, rect.w])).toEqual([[20, 400], [60, 400]])
    const plain = recorder()
    drawTape(plain.g, many, columns, { ...options, palette })
    expect(plain.rects.some((rect) => rect.w === 400)).toBe(false)
  })

  it('数量照设置的写法，时间可带毫秒', () => {
    const { g, texts } = recorder()
    drawTape(g, [{ id: 'a', time: new Date(2026, 9, 7, 9, 5, 3, 7).getTime(), price: 100, amount: 12_345, side: 'buy' }], columns,
      { ...base, size: { abbreviate: false, digits: 1 }, milliseconds: true, width: 400, height: 20, rowHeight: 20, palette, decimals: 0, average: 0, max: 0 })
    expect(texts.map((item) => item.text)).toEqual(['100', '12,345.0', '09:05:03.007'])
  })
})

describe('Tape 配色', () => {
  const theme: Record<string, string> = { '--ink-100': '#t1', '--ink-200': '#t2', '--ink-300': '#t3', '--pnl-up': '#up', '--pnl-down': '#down' }
  const read = (name: string) => theme[name] ?? ''

  it('设置留空用主题色，没有隔行色', () => {
    expect(tapePalette(read, { buy: '', sell: '', altRow: '' })).toEqual({ text: '#t1', muted: '#t3', neutral: '#t2', buy: '#up', sell: '#down', altRow: null })
  })

  it('设置里改的颜色盖过主题色', () => {
    expect(tapePalette(read, { buy: '#00aaff', sell: '#ff8800', altRow: '#1a1a1a' })).toMatchObject({ buy: '#00aaff', sell: '#ff8800', altRow: '#1a1a1a' })
  })
})
