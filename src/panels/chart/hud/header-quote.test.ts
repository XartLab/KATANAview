// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { headerStats } from './header-quote'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const quote = (patch: Partial<Quote24h> = {}): Quote24h => ({
  last: 110_000,
  changePercent: 10,
  quoteVolume: 6_670_000_000,
  ...patch,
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
