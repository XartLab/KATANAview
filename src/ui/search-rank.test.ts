// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { rankOption } from './search-rank'

describe('rankOption', () => {
  it('保留 cmdk 的连字符、跨字段和别名匹配', () => {
    expect(rankOption(['BTC-USDT-SWAP'], [], 'BTC USDT')).toBeGreaterThan(0)
    expect(rankOption(['半导体'], ['pt01801081'], '半导体 pt01801081')).toBeGreaterThan(0)
    expect(rankOption(['现货'], ['BTC-USDT'], '现货 BTC USDT')).toBeGreaterThan(0)
  })

  it('完全相同 > 开头 > 词开头 > 包含 > 模糊 > 不匹配', () => {
    const exact = rankOption(['RSI'], [], 'rsi')
    const prefix = rankOption(['RSI Strategy'], [], 'rsi')
    const word = rankOption(['Stochastic RSI'], [], 'rsi')
    const includes = rankOption(['Diversity'], [], 'rsi')
    const fuzzy = rankOption(['Parabolic SAR Index'], [], 'rsi')
    const none = rankOption(['MACD'], [], 'rsi')
    expect([exact, prefix, word, includes, fuzzy]).toEqual(
      Array.from([exact, prefix, word, includes, fuzzy]).sort((a, b) => b - a),
    )
    expect(new Set([exact, prefix, word, includes, fuzzy]).size).toBe(5)
    expect(none).toBe(0)
  })

  it('中英文名各算各的，取高的；空搜索都留着', () => {
    expect(rankOption(['RSI 策略', 'RSI Strategy'], [], 'RSI Strategy')).toBe(1)
    expect(rankOption(['RSI 策略', 'RSI Strategy'], [], '策略')).toBeGreaterThan(rankOption(['旧策略'], [], '策略'))
    expect(rankOption(['x'], [], '  ')).toBe(1)
  })

  it('keywords 比名字低一档：名字开头命中的排在只靠 id 命中的前面', () => {
    expect(rankOption(['RSI Strategy'], ['tv-rsi'], 'rsi')).toBeGreaterThan(rankOption(['Momentum'], ['rsi'], 'rsi'))
  })
})

describe('策略下拉里搜 RSI', () => {
  const ITEMS = [
    ['抛物线转向策略 · Parabolic SAR Strategy', 'tv-parabolic-sar'],
    ['连涨/连跌策略 · Consecutive Up/Down Strategy', 'tv-consecutive'],
    ['价格通道策略 · Price Channel Strategy', 'tv-price-channel'],
    ['外包线策略 · OutSide Bar Strategy', 'tv-outside-bar'],
    ['RSI 策略 · RSI Strategy', 'tv-rsi'],
    ['超级趋势策略 · Supertrend Strategy', 'tv-supertrend'],
  ] as const
  it('RSI 策略排第一', () => {
    const scored = ITEMS.map(([text, id]) => ({ id, score: rankOption([text, ...text.split(' · ')], [id], 'RSI') }))
    scored.sort((a, b) => b.score - a.score)
    expect(scored[0]!.id).toBe('tv-rsi')
    expect(scored[0]!.score).toBeGreaterThan(scored[1]!.score)
  })
})
