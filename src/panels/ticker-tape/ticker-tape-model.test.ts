// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market'
import { copiesToFill, loopSeconds, speedOf, tapeItems } from './ticker-tape-model'

const quote = (last: number, changePercent: number): Quote24h => ({ last, changePercent, quoteVolume: 0 })

describe('tapeItems', () => {
  it('每个品种写代码、价格、涨跌，按涨跌着色；没有行情写「—」', () => {
    const quotes = new Map([
      ['AAAUSDT@sim', quote(101.5, 1.234)],
      ['BBBUSDT@sim', quote(9, -0.5)],
      ['CCCUSDT@sim', quote(3, 0)],
    ])
    const items = tapeItems(
      ['AAAUSDT@sim', 'BBBUSDT@sim', 'CCCUSDT@sim', 'DDDUSDT@sim'],
      () => undefined,
      (ref) => quotes.get(ref) ?? null,
    )
    expect(items.map((item) => [item.code, item.change, item.direction])).toEqual([
      ['AAAUSDT', '+1.23%', 'up'],
      ['BBBUSDT', '-0.50%', 'down'],
      ['CCCUSDT', '0.00%', 'flat'],
      ['DDDUSDT', '—', 'flat'],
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

  it('一圈的时长跟走过的品种数成正比，快档更短', () => {
    expect(loopSeconds(3, 2, 'normal')).toBe(24)
    expect(loopSeconds(3, 2, 'fast')).toBeLessThan(loopSeconds(3, 2, 'slow'))
    expect(loopSeconds(0, 1, 'normal')).toBeGreaterThan(0)
  })

  it('不认识的速度当中档', () => {
    expect(speedOf('fast')).toBe('fast')
    expect(speedOf('warp')).toBe('normal')
  })
})
