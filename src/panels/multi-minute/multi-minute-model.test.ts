// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Watchlist } from '../kit/symbol/watchlists'
import { cellPath, cellRefs, cellView, CELL_VIEW, columnChoice, gridFor, MAX_CELLS } from './multi-minute-model'

beforeAll(() => activateLocale('zh-CN'))

const stock = (symbol: string, patch: Partial<Instrument> = {}): Instrument => ({
  ref: `${symbol}.XSHG`,
  code: symbol,
  symbol,
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: symbol,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  board: 'main',
  ...patch,
})
const MAOTAI = stock('600519', { name: '贵州茅台' })
describe('折线与基准线', () => {
  it('纵轴围绕昨收对称：偏离最大的那一边顶到上下边，基准线在正中', () => {
    const path = cellPath(
      [
        { x: 0, close: 9.5 },
        { x: 0.5, close: 10.2 },
        { x: 1, close: 10 },
      ],
      10,
    )
    expect(path.baseline).toBe(CELL_VIEW.height / 2)
    const ys = path.line.split(' ').map((pair) => Number(pair.split(',')[1]))
    // 最大偏离是 0.5（9.5）：画在底边内 3 处；10.2 偏离 0.2，在中线之上 0.2 / 0.5 的高度；收在 10 正好在中线。
    expect(ys[0]).toBeCloseTo(CELL_VIEW.height - 3, 5)
    expect(ys[1]).toBeCloseTo(CELL_VIEW.height / 2 - (0.2 / 0.5) * (CELL_VIEW.height / 2 - 3), 5)
    expect(ys[2]).toBeCloseTo(CELL_VIEW.height / 2, 5)
    expect(path.line.split(' ')[2].startsWith(`${CELL_VIEW.width}.00,`)).toBe(true)
  })

  it('没有昨收取第一个点做基准；点少于两个不画线；一点偏离也没有画在正中', () => {
    expect(cellPath([{ x: 0.1, close: 5 }], null).line).toBe('')
    expect(cellPath([], 10)).toEqual({ line: '', baseline: CELL_VIEW.height / 2 })
    const flat = cellPath(
      [
        { x: 0, close: 5 },
        { x: 1, close: 5 },
      ],
      null,
    )
    expect(flat.line).toBe(`0.00,${CELL_VIEW.height / 2}.00 ${CELL_VIEW.width}.00,${CELL_VIEW.height / 2}.00`)
  })
})

describe('一格的字', () => {
  const points = [
    { x: 0, close: 10.1 },
    { x: 0.5, close: 10.5 },
  ]

  it('涨：现价取实时报价，涨跌幅按交易所给的昨收算，涨跌额带符号', () => {
    const view = cellView(
      '600519.XSHG',
      MAOTAI,
      { last: 10.5, changePercent: 99, quoteVolume: 0, prevClose: 10 },
      { points },
    )
    expect(view.price).toBe('10.50')
    expect(view.change).toBe('+0.50')
    expect(view.percent).toBe('+5.00%')
    expect(view.tone).toBe('up')
    expect(view.name).toBe('贵州茅台')
    expect(view.prevClose).toBe(10)
    expect(view.line).not.toBe('')
  })

  it('跌；平', () => {
    const quote = { quoteVolume: 0, changePercent: 0 }
    expect(cellView('r', MAOTAI, { ...quote, last: 9.5, prevClose: 10 }, null).tone).toBe('down')
    expect(cellView('r', MAOTAI, { ...quote, last: 10, prevClose: 10 }, null).tone).toBe('flat')
  })

  it('没有昨收：涨跌幅用报价自带的，没有涨跌额', () => {
    const view = cellView('r', MAOTAI, { last: 10.5, changePercent: 2, quoteVolume: 0 }, null)
    expect(view.percent).toBe('+2.00%')
    expect(view.change).toBeUndefined()
    expect(view.tone).toBe('up')
  })

  it('什么数都没有：写「—」、线是空的、不画假数据', () => {
    const view = cellView('600519.XSHG', undefined, null, null)
    expect(view.price).toBe('—')
    expect(view.percent).toBe('—')
    expect(view.line).toBe('')
    expect(view.tone).toBe('flat')
    expect(view.code).toBe('600519.XSHG')
  })

  it('没有报价时现价取最后一根 K 线的收盘', () => {
    expect(cellView('r', MAOTAI, null, { points }).price).toBe('10.50')
  })
})

describe('一屏的格子', () => {
  it('固定列数：不超过品种数', () => {
    expect(gridFor(12, 1000, 600, '3')).toEqual({ columns: 3, rows: 4 })
    expect(gridFor(2, 1000, 600, '6')).toEqual({ columns: 2, rows: 1 })
  })

  it('auto：12 只放进 1000×600 的面板排成 4 列 3 行（每格 250×200，最接近 1.5 的宽高比）', () => {
    expect(gridFor(12, 1000, 600, 'auto')).toEqual({ columns: 4, rows: 3 })
  })

  it('auto：窄长的面板少排几列；宽扁的多排几列', () => {
    expect(gridFor(12, 300, 900, 'auto').columns).toBeLessThanOrEqual(2)
    expect(gridFor(12, 1800, 300, 'auto').columns).toBeGreaterThanOrEqual(6)
  })

  it('auto：还没量出尺寸时按平方根；没有品种是 0 行', () => {
    expect(gridFor(12, 0, 0, 'auto')).toEqual({ columns: 4, rows: 3 })
    expect(gridFor(0, 800, 600, 'auto').rows).toBe(0)
  })

  it('列数设置认不得的值按 auto', () => {
    expect(columnChoice('4')).toBe('4')
    expect(columnChoice('7')).toBe('auto')
    expect(columnChoice(undefined)).toBe('auto')
  })
})

describe('哪些品种上屏', () => {
  const symbols = (...codes: string[]) => codes.map((code) => ({ type: 'symbol' as const, ref: `${code}.XSHG` }))
  const list: Watchlist = {
    id: 'w1',
    name: '自选',
    sort: null,
    items: [
      ...symbols('600001'),
      { type: 'section', id: 's1', name: '白酒', collapsed: false },
      ...symbols('600519', '000858'),
      { type: 'section', id: 's2', name: '银行', collapsed: true },
      ...symbols('601398'),
    ],
  }

  it('不选分组：整个列表，按列表里的顺序（折叠的分组也在）', () => {
    expect(cellRefs(list, '')).toEqual({
      refs: ['600001.XSHG', '600519.XSHG', '000858.XSHG', '601398.XSHG'],
      hidden: 0,
    })
  })

  it('选一个分组：只有它下面的；找不到的分组按整个列表', () => {
    expect(cellRefs(list, 's1').refs).toEqual(['600519.XSHG', '000858.XSHG'])
    expect(cellRefs(list, 'gone').refs).toHaveLength(4)
  })

  it(`超过 ${MAX_CELLS} 只只取前面的，多出的只数写在 hidden 里`, () => {
    const many: Watchlist = { ...list, items: symbols(...Array.from({ length: 30 }, (_, i) => String(600000 + i))) }
    const result = cellRefs(many, '')
    expect(result.refs).toHaveLength(MAX_CELLS)
    expect(result.hidden).toBe(6)
  })
})
