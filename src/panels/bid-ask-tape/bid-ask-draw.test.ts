// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import {
  SPREAD_COLUMN_IDS,
  drawSpreadTape,
  layoutSpreadColumns,
  spreadPalette,
  type SpreadPalette,
} from './bid-ask-draw'
import type { SpreadRow } from './bid-ask-model'

function recorder() {
  const rects: { y: number; fill: string }[] = []
  const texts: { text: string; x: number; y: number; align: string; fill: string }[] = []
  const g = {
    fillStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect() {},
    fillRect(_x: number, y: number) {
      rects.push({ y, fill: String(this.fillStyle) })
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, align: this.textAlign, fill: String(this.fillStyle) })
    },
  }
  return { g: g as unknown as CanvasRenderingContext2D, rects, texts }
}

const palette: SpreadPalette = {
  text: '#fff',
  muted: '#888',
  buy: '#0f0',
  sell: '#f00',
  between: '#00f',
  outside: '#fa0',
  altRow: null,
}
const row = (patch: Partial<SpreadRow>): SpreadRow => ({
  time: 0,
  bid: 100,
  ask: 101,
  bidSize: 0,
  betweenSize: 0,
  askSize: 0,
  belowBid: false,
  aboveAsk: false,
  delta: 0,
  ...patch,
})
const columns = layoutSpreadColumns(
  SPREAD_COLUMN_IDS.map((id) => ({ id, visible: true, width: 100 })),
  700,
)
const options = {
  width: 700,
  height: 40,
  rowHeight: 20,
  palette,
  font: '12px sans-serif',
  decimals: 1,
  size: AUTO_SIZE,
  milliseconds: false,
}

describe('Bid/Ask Tape 画法', () => {
  it('打在卖一的用买色、打在买一的用卖色、价差内的用价差内色；有扫穿的那一列用价差外色；0 的格子空着', () => {
    const { g, texts } = recorder()
    drawSpreadTape(
      g,
      [row({ askSize: 2, betweenSize: 1, delta: 3, aboveAsk: true }), row({ bidSize: 4, delta: -1 })],
      columns,
      options,
    )
    const first = texts.filter((item) => item.y === 10).map((item) => [item.text, item.fill])
    expect(first).toEqual([
      [expect.any(String), '#888'],
      ['100.0', '#fff'],
      ['101.0', '#fff'],
      ['+3.00', '#0f0'],
      ['1.00', '#00f'],
      ['2.00', '#fa0'],
    ])
    const second = texts.filter((item) => item.y === 30).map((item) => [item.text, item.fill])
    expect(second.slice(3)).toEqual([
      ['-1.00', '#f00'],
      ['4.00', '#f00'],
    ])
  })

  it('没扫穿时 Bid、Ask 列是卖色、买色；Delta 是 0 时用字色', () => {
    const { g, texts } = recorder()
    drawSpreadTape(g, [row({ bidSize: 1, askSize: 1 })], columns, options)
    expect(texts.slice(3).map((item) => [item.text, item.fill])).toEqual([
      ['0', '#fff'],
      ['1.00', '#f00'],
      ['1.00', '#0f0'],
    ])
  })

  it('时间靠左，其余靠右；隔行底纹按行的位置画', () => {
    const { g, texts, rects } = recorder()
    drawSpreadTape(g, [row({ askSize: 1 }), row({ askSize: 1 })], columns, {
      ...options,
      palette: { ...palette, altRow: '#222' },
    })
    expect(texts[0]).toMatchObject({ x: 8, align: 'left' })
    expect(texts[1]).toMatchObject({ x: 192, align: 'right' })
    expect(rects.filter((item) => item.fill === '#222').map((item) => item.y)).toEqual([20])
  })

  it('配色：留空用主题色（买卖用涨跌色，价差内、价差外用成交带的两个色）', () => {
    const read = (name: string) => `[${name}]`
    expect(spreadPalette(read, { buy: '', sell: '', between: '', outside: '' }, '')).toEqual({
      text: '[--ink-100]',
      muted: '[--ink-300]',
      buy: '[--pnl-up]',
      sell: '[--pnl-down]',
      between: '[--trade-between]',
      outside: '[--trade-outside]',
      altRow: null,
    })
    expect(spreadPalette(read, { buy: '#1', sell: '#2', between: '#3', outside: '#4' }, '#5')).toMatchObject({
      buy: '#1',
      sell: '#2',
      between: '#3',
      outside: '#4',
      altRow: '#5',
    })
  })
})
