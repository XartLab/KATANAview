// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import { copiesToFill, loopSeconds, speedOf, tapeItems } from './ticker-tape-model'

const quote = (last: number, changePercent: number): Quote24h => ({ last, changePercent, quoteVolume: 0 })

describe('tapeItems', () => {
  it('同名品种保留各自的来源和联动身份', () => {
    const refs = ['BTCUSDT.OKX', 'BTCUSDT.BINANCE']
    const rows = tapeItems(
      refs,
      () => undefined,
      (ref) => (ref === refs[0] ? quote(110, 10) : null),
    )
    expect(rows.map((row) => row.id)).toEqual(refs)
    expect(rows[0].change).toBeCloseTo(10)
    expect(rows[1].last).toBeNaN()
  })
  it('每个品种写代码、价格、涨跌，按涨跌着色；没有行情写「—」', () => {
    const quotes = new Map([
      ['AAAUSDT.SIM', quote(101.5, 1.234)],
      ['BBBUSDT.SIM', quote(9, -0.5)],
      ['CCCUSDT.SIM', quote(3, 0)],
    ])
    const items = tapeItems(
      ['AAAUSDT.SIM', 'BBBUSDT.SIM', 'CCCUSDT.SIM', 'DDDUSDT.SIM'],
      () => undefined,
      (ref) => quotes.get(ref) ?? null,
    )
    expect(items.map((item) => [item.symbol, item.changePct])).toEqual([
      ['AAAUSDT', 1.234],
      ['BBBUSDT', -0.5],
      ['CCCUSDT', 0],
      ['DDDUSDT', Number.NaN],
    ])
    expect(items[0].price).toBe('101.5')
    expect(items[3].price).toBe('—')
  })
})

describe('滚动', () => {
  it('一份比条窄时接够份数，宽的只要一份', () => {
    expect(copiesToFill(900, 300)).toBe(3)
    expect(copiesToFill(900, 400)).toBe(3)
    expect(copiesToFill(300, 900)).toBe(1)
    expect(copiesToFill(300, 0)).toBe(1)
  })

  it('一圈走过一份列表：时长跟品种数成正比、跟接了几份无关，快档更短', () => {
    expect(loopSeconds(3, 'normal')).toBe(12)
    expect(loopSeconds(3, 'fast')).toBeLessThan(loopSeconds(3, 'slow'))
    expect(loopSeconds(0, 'normal')).toBeGreaterThan(0)
  })

  it('不认识的速度当中档', () => {
    expect(speedOf('fast')).toBe('fast')
    expect(speedOf('warp')).toBe('normal')
  })
})
