import type { Quote24h } from '@katanaview/market'
import { describe, expect, it } from 'vite-plus/test'
import { headerPrice, headerStats } from './header-quote'

const quote = (patch: Partial<Quote24h> = {}): Quote24h => ({
  last: 107_620.5,
  changePercent: 2.97,
  quoteVolume: 6_670_000_000,
  ...patch,
})

describe('图表头的价格', () => {
  it('最新价带千分位、按品种精度，涨跌幅带正号与方向', () => {
    expect(headerPrice(quote(), 1)).toEqual({ last: '107,620.5', change: '+2.97%', tone: 'up' })
    expect(headerPrice(quote({ changePercent: -1.76 }), 1)).toMatchObject({ change: '-1.76%', tone: 'down' })
    expect(headerPrice(quote({ changePercent: 0 }), 1)).toMatchObject({ change: '0.00%', tone: null })
  })

  it('没有行情就没有价格（不放「—」占位）', () => {
    expect(headerPrice(null, 2)).toBeNull()
    expect(headerPrice(quote({ last: Number.NaN }), 2)).toBeNull()
  })
})

describe('图表头的统计块', () => {
  it('没有行情一块都没有', () => {
    expect(headerStats(null)).toEqual([])
  })

  it('有哪块数据才出哪块：只有成交额（现货、模拟行情）就只有 24H 成交量，不补空块', () => {
    expect(headerStats(quote()).map((stat) => [stat.label, stat.value])).toEqual([['24H 成交量', '6.7B']])
  })

  it('永续的持仓量与资金费率有数据就跟在后面，顺序固定；费率为负标成下跌色', () => {
    const stats = headerStats(quote({ openInterest: 1_400_000_000, fundingRate: 0.0001 }))
    expect(stats.map((stat) => [stat.id, stat.value])).toEqual([
      ['volume24h', '6.7B'],
      ['openInterest', '1.4B'],
      ['funding', '+0.0100%'],
    ])
    expect(headerStats(quote({ fundingRate: -0.0002 })).at(-1)).toMatchObject({ value: '-0.0200%', tone: 'down' })
  })

  it('「下一事件」没有数据源，不出现', () => {
    expect(headerStats(quote({ openInterest: 1, fundingRate: 0 })).map((stat) => stat.label)).not.toContain('下一事件')
  })
})
