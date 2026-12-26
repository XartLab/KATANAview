// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote, Trade } from '@katanaview/chart'
import { AUTO_SIZE, formatQuantity } from '@katana-ui/react/quant/format'
import {
  TAPE_COLUMN_IDS,
  bestSizeText,
  drawTape,
  layoutTapeColumns,
  tapePalette,
  type TapeDrawOptions,
  type TapePalette,
} from './tape-draw'
import { mergeTrades, tapeRows } from '../kit/tape-model'

function recorder() {
  const rects: { x: number; y: number; w: number; fill: string; alpha: number }[] = []
  const texts: { text: string; x: number; y: number; align: string; fill: string; font: string }[] = []
  const g = {
    fillStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    clearRect() {},
    fillRect(x: number, y: number, w: number) {
      // 整面铺底色那一笔算清屏，不计进矩形（画布不透明）。
      if (this.fillStyle === '#000') return
      rects.push({ x, y, w, fill: String(this.fillStyle), alpha: this.globalAlpha })
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, align: this.textAlign, fill: String(this.fillStyle), font: this.font })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts }
}

const palette: TapePalette = {
  background: '#000',
  text: '#fff',
  muted: '#888',
  buy: '#0f0',
  sell: '#f00',
  neutral: '#ccc',
  between: '#00f',
  outside: '#fa0',
  separated: '#f60',
  altRow: null,
}
const base = {
  units: 'base',
  size: AUTO_SIZE,
  milliseconds: false,
  previousLevel1: false,
  font: '12px sans-serif',
} as const
const quote = (bid: number, ask: number, bidSize = 1, askSize = 2): Quote => ({ bid, bidSize, ask, askSize })
const trade = (
  id: string,
  price: number,
  amount: number,
  side: Trade['side'],
  before?: Quote,
  after?: Quote,
  time = 0,
): Trade => ({ id, time, price, amount, side, before, after })
/** 成交按给的顺序（最新的在前）各成一行。 */
const rows = (...trades: Trade[]) => tapeRows(trades, false)
const layout = (ids: readonly string[]) =>
  layoutTapeColumns(
    ids.map((id) => ({ id, visible: true, width: 100 })),
    400,
  )
const columns = layout(['bar', 'price', 'size', 'time'])

describe('Tape 画法', () => {
  it('最新的一笔在最上面；价格按方向上色；大单的价格与数量加粗', () => {
    const { g, texts } = recorder()
    drawTape(g, rows(trade('a', 100, 10, 'buy'), trade('b', 99, 1, 'sell')), columns, {
      ...base,
      width: 400,
      height: 40,
      rowHeight: 20,
      palette,
      decimals: 1,
      average: 150,
      max: 1000,
    })
    const prices = texts.filter((item) => item.text === '100.0' || item.text === '99.0')
    expect(prices.map((item) => [item.text, item.y, item.fill, item.font])).toEqual([
      ['100.0', 10, '#0f0', '600 12px sans-serif'],
      ['99.0', 30, '#f00', '12px sans-serif'],
    ])
    expect(texts.find((item) => item.text === '10.00')!.font).toBe('600 12px sans-serif')
  })

  it('强度条贴着最左边，长短按金额相对最大的一笔，颜色跟方向；再小也看得见', () => {
    const { g, rects } = recorder()
    drawTape(g, rows(trade('a', 100, 10, 'buy'), trade('b', 100, 0.001, 'sell')), columns, {
      ...base,
      width: 400,
      height: 40,
      rowHeight: 20,
      palette,
      decimals: 1,
      average: 0,
      max: 1000,
    })
    expect(rects.map((rect) => [rect.x, rect.w, rect.fill])).toEqual([
      [2, 96, '#0f0'],
      [2, 2, '#f00'],
    ])
  })

  it('只画放得下的行', () => {
    const { g, texts } = recorder()
    const many = rows(...Array.from({ length: 50 }, (_, index) => trade(String(index), 100, 1, 'buy')))
    drawTape(g, many, columns, {
      ...base,
      width: 400,
      height: 60,
      rowHeight: 20,
      palette,
      decimals: 0,
      average: 0,
      max: 100,
    })
    expect(texts.filter((item) => item.align === 'left').length).toBe(3)
  })

  it('设了隔行底色时偶数行（第 2、4 行）整行铺底，没设不铺', () => {
    const many = rows(...Array.from({ length: 4 }, (_, index) => trade(String(index), 100, 1, 'buy')))
    const options: TapeDrawOptions = {
      ...base,
      width: 400,
      height: 80,
      rowHeight: 20,
      palette: { ...palette, altRow: '#222' },
      decimals: 0,
      average: 0,
      max: 0,
    }
    const striped = recorder()
    drawTape(striped.g, many, columns, options)
    expect(striped.rects.filter((rect) => rect.fill === '#222').map((rect) => [rect.y, rect.w])).toEqual([
      [20, 400],
      [60, 400],
    ])
    const plain = recorder()
    drawTape(plain.g, many, columns, { ...options, palette })
    expect(plain.rects.some((rect) => rect.w === 400)).toBe(false)
  })

  it('数量照设置的写法，时间可带毫秒', () => {
    const { g, texts } = recorder()
    drawTape(
      g,
      rows(trade('a', 100, 12_345, 'buy', undefined, undefined, new Date(2026, 9, 7, 9, 5, 3, 7).getTime())),
      columns,
      {
        ...base,
        size: { abbreviate: false, digits: 1 },
        milliseconds: true,
        width: 400,
        height: 20,
        rowHeight: 20,
        palette,
        decimals: 0,
        average: 0,
        max: 0,
      },
    )
    expect(texts.map((item) => item.text)).toEqual(['100', '12,345.0', '09:05:03.007'])
  })

  it('价差内、价差外（扫穿）的价格另上色，其余按方向（ATAS 改的是文字色）', () => {
    const { g, texts } = recorder()
    drawTape(
      g,
      rows(
        trade('in', 100.5, 1, 'buy', quote(100, 101)),
        trade('out', 101.5, 1, 'buy', quote(100, 101)),
        trade('at', 101, 1, 'buy', quote(100, 101)),
      ),
      columns,
      { ...base, width: 400, height: 60, rowHeight: 20, palette, decimals: 1, average: 0, max: 0 },
    )
    expect(texts.filter((item) => item.align === 'left').map((item) => [item.text, item.fill])).toEqual([
      ['100.5', '#00f'],
      ['101.5', '#fa0'],
      ['101.0', '#0f0'],
    ])
  })

  it('买一、卖一、挂单量列：默认成交后的，打开「显示成交前的」换成成交前的；+/- 与平均量', () => {
    const all = layoutTapeColumns(
      TAPE_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
      900,
    )
    const list = tapeRows(
      mergeTrades(
        [],
        [
          trade('a', 100, 1, 'buy', quote(99, 100)),
          trade('b', 101, 1, 'buy', quote(99, 100, 5, 6), quote(100, 101, 7, 8), 1),
          trade('c', 101, 3, 'buy', quote(99, 100, 5, 6), quote(100, 101, 7, 8), 1),
        ],
      ),
      true,
    )
    const after = recorder()
    drawTape(after.g, list, all, {
      ...base,
      width: 900,
      height: 20,
      rowHeight: 20,
      palette,
      decimals: 0,
      average: 0,
      max: 0,
    })
    expect(after.texts.map((item) => item.text)).toEqual([
      '101',
      '4.00',
      expect.any(String),
      '+',
      '100',
      '101',
      '7.00 / 8.00',
      '2.00',
    ])
    const before = recorder()
    drawTape(before.g, list, all, {
      ...base,
      previousLevel1: true,
      width: 900,
      height: 20,
      rowHeight: 20,
      palette,
      decimals: 0,
      average: 0,
      max: 0,
    })
    expect(before.texts.slice(4, 7).map((item) => item.text)).toEqual(['99', '100', '5.00 / 6.00'])
  })

  it('单笔高亮：范围里的那一行铺一层淡的底色', () => {
    const { g, rects } = recorder()
    const list = rows(trade('big', 100, 5, 'buy'), trade('small', 100, 1, 'buy'))
    drawTape(g, list, columns, {
      ...base,
      width: 400,
      height: 40,
      rowHeight: 20,
      palette,
      decimals: 0,
      average: 0,
      max: 0,
      marked: (row) => row.amount >= 5,
    })
    expect(rects.filter((rect) => rect.fill === '#f60').map((rect) => [rect.y, rect.w, rect.alpha])).toEqual([
      [0, 400, 0.28],
    ])
  })
})

describe('Tape 买一卖一行的数量', () => {
  const level = { price: 100, size: 3 }

  it('币模式写挂单量，$ 模式写 价格 × 挂单量，与成交行同一格式', () => {
    expect(bestSizeText(level, 'base', AUTO_SIZE)).toBe('3.00')
    expect(bestSizeText(level, 'usd', AUTO_SIZE)).toBe('$300')
    expect(bestSizeText(level, 'usd', AUTO_SIZE)).toBe(formatQuantity(100 * 3, 'usd', AUTO_SIZE))
  })

  it('盘口没到或价、量不是有限数，写「—」', () => {
    expect(bestSizeText(null, 'usd', AUTO_SIZE)).toBe('—')
    expect(bestSizeText({ price: Number.NaN, size: 3 }, 'usd', AUTO_SIZE)).toBe('—')
    expect(bestSizeText({ price: 100, size: Number.POSITIVE_INFINITY }, 'base', AUTO_SIZE)).toBe('—')
  })

  it('画出来：$ 模式数量列里买一、卖一两行都是金额', () => {
    const { g, texts } = recorder()
    drawTape(g, [], columns, {
      ...base,
      units: 'usd',
      width: 400,
      height: 40,
      rowHeight: 20,
      palette,
      decimals: 1,
      average: 0,
      max: 0,
      best: { ask: { price: 101, size: 3 }, bid: { price: 100, size: 7 } },
    })
    expect(
      texts.filter((item) => item.align === 'right' && item.text.startsWith('$')).map((item) => item.text),
    ).toEqual(['$303', '$700'])
  })
})

describe('Tape 配色', () => {
  const theme: Record<string, string> = {
    '--ink-100': '#t1',
    '--ink-200': '#t2',
    '--ink-300': '#t3',
    '--pnl-up': '#up',
    '--pnl-down': '#down',
    '--trade-between': '#in',
    '--trade-outside': '#out',
    '--poc': '#poc',
  }
  const read = (name: string) => theme[name] ?? ''
  const empty = { buy: '', sell: '', between: '', outside: '', separated: '' }

  it('设置留空用主题色（价差内、价差外用成交带的两个色，单笔高亮用 POC 色），没有隔行色', () => {
    expect(tapePalette(read, empty, '')).toEqual({
      background: '',
      text: '#t1',
      muted: '#t3',
      neutral: '#t2',
      buy: '#up',
      sell: '#down',
      between: '#in',
      outside: '#out',
      separated: '#poc',
      altRow: null,
    })
  })

  it('设置里改的颜色盖过主题色', () => {
    expect(
      tapePalette(
        read,
        { ...empty, buy: '#00aaff', sell: '#ff8800', between: '#1', outside: '#2', separated: '#3' },
        '#1a1a1a',
      ),
    ).toMatchObject({
      buy: '#00aaff',
      sell: '#ff8800',
      between: '#1',
      outside: '#2',
      separated: '#3',
      altRow: '#1a1a1a',
    })
  })
})
