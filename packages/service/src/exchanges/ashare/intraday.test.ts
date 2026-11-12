// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { intradayRows } from './intraday.ts'
import { parseDays } from './tencent.ts'

// 腾讯分时的形状照 2026-11-12 的真实响应（tencent.ts 的 parseDays 注释）。
const payload = (code: string, days: { date: string; prec: string; data: string[] }[]) => ({
  code: 0,
  data: { [code]: { data: days, qt: { [code]: ['1', 'Name', code.slice(2)] } } },
})

describe('腾讯分时 → cn.intraday', () => {
  it('15:00 之后的盘后固定价格交易不收；北交所的点没有成交额是空', () => {
    const stock = parseDays(
      payload('sh600519', [
        {
          date: '20261112',
          prec: '1402.30',
          data: ['0930 1395.13 257 35854841.00', '1500 1404 900 99', '1501 1404 901 100'],
        },
      ]),
      { venue: 'XSHG', code: '600519' },
    )
    expect(stock.days[0].points.map((point) => point.clock)).toEqual(['09:30', '15:00'])
    expect(stock).toMatchObject({ name: 'Name', days: [{ date: '2026-11-12', prevClose: 1402.3 }] })
    const bj = parseDays(payload('bj920992', [{ date: '20261112', prec: '10.8', data: ['0930 10.74 0'] }]), {
      venue: 'BJSE',
      code: '920992',
    })
    expect(bj.days[0].points).toEqual([{ clock: '09:30', price: 10.74, cumAmount: null }])
  })

  it('格式不对报格式变了；没有这个品种的节点当被限流的空响应', () => {
    expect(() =>
      parseDays(payload('sh000001', [{ date: '2026-11-12', prec: '1', data: [] }]), { venue: 'XSHG', code: '000001' }),
    ).toThrow('格式不对')
    expect(() => parseDays({ code: 0, data: {} }, { venue: 'XSHG', code: '000001' })).toThrow('空响应')
  })

  it('当天还没有点（开盘前）就用最近一个有点的交易日，昨天按同一个 HH:MM 对上', () => {
    const fetched = parseDays(
      payload('sh000001', [
        { date: '20261113', prec: '3680', data: [] },
        { date: '20261112', prec: '3680', data: ['0930 3680 1 100', '0931 3698.4 2 300'] },
        { date: '20261111', prec: '3660', data: ['0930 3670 1 80'] },
      ]),
      { venue: 'XSHG', code: '000001' },
    )
    const rows = intradayRows({ venue: 'XSHG', code: '000001' }, fetched)
    expect(rows).toEqual([
      {
        symbol: '000001.XSHG',
        name: 'Name',
        time: Date.parse('2026-11-12T01:30:00Z'),
        clock: '09:30',
        price: 3680,
        changePercent: 0,
        cumAmount: 100,
        prevCumAmount: 80,
      },
      {
        symbol: '000001.XSHG',
        name: 'Name',
        time: Date.parse('2026-11-12T01:31:00Z'),
        clock: '09:31',
        price: 3698.4,
        changePercent: 0.5,
        cumAmount: 300,
        prevCumAmount: null,
      },
    ])
  })
})
