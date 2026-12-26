// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/i18n'
import { describe, expect, it } from 'vite-plus/test'
import { coverageText, estimatedFrom, replayCoverage } from './replay-coverage'

const BTC = 'BTC-USDT-SWAP.OKX'
const HOUR = 3_600_000
const WALL = Date.UTC(2026, 9, 22, 12)
const FIRST = Date.UTC(2019, 8, 8)
const HISTORY = [
  { product: 'perp', finest: 'M1', tradesWindowMs: 48 * HOUR, text: '' },
  { product: 'spot', finest: 'S1', tradesWindowMs: null, text: '' },
]

describe('回放起点的覆盖范围', () => {
  it('永续：逐笔只有最近 48 小时，更早的起点按 1 分钟 K 线估算', () => {
    const coverage = replayCoverage(FIRST, HISTORY, 'perp', BTC, WALL)
    expect(coverage).toEqual({ first: FIRST, tradesFrom: WALL - 48 * HOUR, finest: '1 分钟' })
    expect(estimatedFrom(coverage, WALL - 55 * HOUR)).toBe(true)
    expect(estimatedFrom(coverage, WALL - 47 * HOUR)).toBe(false)
    expect(coverageText(coverage, 'utc')).toBe(
      '数据从 2019-09-08 00:00:00 起。能撮合的逐笔从 2026-10-20 12:00:00 起；更早的起点图照常回放，回放交易按 1 分钟 K 线估算。',
    )
  })

  it('现货、没有声明的产品与数据源（模拟市场）：全程有逐笔', () => {
    for (const coverage of [
      replayCoverage(FIRST, HISTORY, 'spot', BTC, WALL),
      replayCoverage(FIRST, HISTORY, 'option', BTC, WALL),
      replayCoverage(FIRST, undefined, 'perp', BTC, WALL),
      replayCoverage(FIRST, HISTORY, undefined, BTC, WALL),
    ]) {
      expect(coverage.tradesFrom).toBeNull()
      expect(estimatedFrom(coverage, FIRST)).toBe(false)
    }
    expect(coverageText(replayCoverage(FIRST, HISTORY, 'spot', BTC, WALL), 'utc')).toBe(
      '数据从 2019-09-08 00:00:00 起。全程有逐笔，回放交易按逐笔撮合。',
    )
  })

  it('数据本身比逐笔窗口还晚开始：逐笔从数据的第一刻起', () => {
    expect(replayCoverage(WALL - HOUR, HISTORY, 'perp', BTC, WALL).tradesFrom).toBe(WALL - HOUR)
  })

  it('现取赶不上回放的数据源：只有本机存着的那一段按逐笔，没存的品种全程估算并说怎么加', () => {
    const history = [
      { ...HISTORY[0], tradesWindowMs: 2000 * HOUR, stored: [{ instrument: BTC, from: WALL - 70 * HOUR, to: null }] },
    ]
    const kept = replayCoverage(FIRST, history, 'perp', BTC, WALL)
    expect(estimatedFrom(kept, WALL - 71 * HOUR)).toBe(true)
    expect(estimatedFrom(kept, WALL - 69 * HOUR)).toBe(false)
    const other = replayCoverage(FIRST, history, 'perp', 'ETH-USDT-SWAP.OKX', WALL)
    expect(estimatedFrom(other, WALL)).toBe(true)
    expect(coverageText(other, 'utc')).toContain('逐笔成交存档')
  })
})
