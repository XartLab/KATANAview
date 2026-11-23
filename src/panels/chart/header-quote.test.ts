// SPDX-License-Identifier: AGPL-3.0-only
import { formatAxisPrice } from '@katanaview/chart'
import type { Quote24h } from '@katanaview/market/instruments'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { headerPrice, headerStats } from './header-quote'
import { activateLocale } from '../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const quote = (patch: Partial<Quote24h> = {}): Quote24h => ({
  last: 110_000,
  changePercent: 10,
  quoteVolume: 6_670_000_000,
  ...patch,
})

describe('图表头的价格', () => {
  it('价是图上最后一根的收盘，不是行情里的 last（评审：头上 107,740.6、轴上 107738.5 对不上）', () => {
    const price = headerPrice({ close: 107_738.5, precision: 1 }, quote({ last: 107_740.6, changePercent: 3 }))
    expect(price?.last).toBe('107738.5')
    expect(price?.last).not.toContain('107740.6')
  })

  it('价格写法跟价格轴是同一个函数：按品种精度、不带千分位（评审：头上 106,741.2、轴上 106741.2）', () => {
    for (const [close, precision] of [
      [106_741.2, 1],
      [107_272, 1],
      [2_635.219, 3],
      [0.22931, 5],
    ] as const) {
      expect(headerPrice({ close, precision }, null)?.last).toBe(formatAxisPrice(close, precision))
    }
    expect(headerPrice({ close: 107_272, precision: 1 }, null)?.last).toBe('107272.0')
  })

  it('涨跌幅按 24 小时前的开盘算：行情反推出开盘价，再拿图上的收盘去比', () => {
    // 开盘 = 110000 / 1.1 = 100000；收盘 105000 → +5.00%，不是行情里的 +10.00%。
    expect(headerPrice({ close: 105_000, precision: 1 }, quote())).toEqual({
      last: '105000.0',
      change: '+5.00%',
      tone: 'up',
    })
    expect(headerPrice({ close: 90_000, precision: 1 }, quote())).toMatchObject({ change: '-10.00%', tone: 'down' })
    expect(headerPrice({ close: 100_000, precision: 1 }, quote())).toMatchObject({ change: '0.00%', tone: null })
  })

  it('后复权（#460）：图上的价乘了复权因子，涨跌用行情的涨跌幅，不拿复权价跟真实开盘价比', () => {
    // 图上 220000（真实 110000 乘因子 2），行情 +10%：不是 220000 / 100000 − 1 = +120%。
    expect(headerPrice({ close: 220_000, precision: 1 }, quote(), true)).toEqual({
      last: '220000.0',
      change: '+10.00%',
      tone: 'up',
    })
    expect(headerPrice({ close: 220_000, precision: 1 }, null, true)).toMatchObject({ change: null })
  })

  it('图还没有数据没有价；有价没有行情只有价、没有涨跌', () => {
    expect(headerPrice(null, quote())).toBeNull()
    expect(headerPrice({ close: Number.NaN, precision: 2 }, quote())).toBeNull()
    expect(headerPrice({ close: 100, precision: 2 }, null)).toEqual({ last: '100.00', change: null, tone: null })
  })
})

describe('图表头的统计块', () => {
  it('没有行情一块都没有', () => {
    expect(headerStats(null, 'USDT')).toEqual([])
  })

  it('成交额叫「成交额」并带计价币：数据源给的是计价货币的数，不是币的个数', () => {
    expect(headerStats(quote(), 'USDT').map((stat) => [stat.label, stat.value])).toEqual([['24H 成交额', '6.7B USDT']])
    expect(
      headerStats(quote(), 'USDT')
        .map((stat) => stat.label)
        .join(),
    ).not.toContain('成交量')
    // 不知道计价币时只写数，不写错的单位。
    expect(headerStats(quote(), null)[0].value).toBe('6.7B')
  })

  it('永续的持仓量与资金费率有数据就跟在后面，顺序固定；费率为负标成下跌色', () => {
    const stats = headerStats(quote({ openInterest: 1_400_000_000, fundingRate: 0.0001 }), 'USDT')
    expect(stats.map((stat) => [stat.id, stat.value])).toEqual([
      ['turnover24h', '6.7B USDT'],
      ['openInterest', '1.4B USDT'],
      ['funding', '+0.0100%'],
    ])
    expect(headerStats(quote({ fundingRate: -0.0002 }), 'USDT').at(-1)).toMatchObject({
      value: '-0.0200%',
      tone: 'down',
    })
  })

  it('图上算出的 24H 成交量排在最前，不靠行情；只算到一部分时标签写算到哪', () => {
    const full = { total: 12_345, coveredMs: 24 * 3_600_000, complete: true }
    expect(headerStats(null, 'USDT', full).map((stat) => [stat.id, stat.label, stat.value])).toEqual([
      ['volume24h', '24H 成交量', '12.3K'],
    ])
    expect(headerStats(quote(), 'USDT', full).map((stat) => stat.label)).toEqual(['24H 成交量', '24H 成交额'])
    const part = { total: 5, coveredMs: 5 * 3_600_000, complete: false }
    expect(headerStats(null, null, part)[0].label).toBe('5H 成交量')
  })

  it('「下一事件」没有数据源，不出现', () => {
    expect(headerStats(quote({ openInterest: 1, fundingRate: 0 }), 'USDT').map((stat) => stat.label)).not.toContain(
      '下一事件',
    )
  })
})
