// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { UpstreamError } from '../http.ts'
import { createIntraday, intradayRows } from './intraday.ts'
import { refOf } from './symbols.ts'
import { parseDays, type Tencent, type TencentDays } from './tencent.ts'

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
        prevClose: 3680,
        amount: 100,
        avgPrice: 3680,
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
        prevClose: 3680,
        amount: 200,
        // (3680 × 100 + 3698.4 × 200) ÷ 300
        avgPrice: 3692.27,
      },
    ])
  })
})

describe('看板的五个指数（#1804 审查）', () => {
  /** 假腾讯：每个指数按 days 给（不给的用 2026-11-12 一天两个点）。 */
  const intraday = (days: Record<string, TencentDays['days']>) => {
    const tencent = {
      days: async (symbol) => ({
        name: symbol.code,
        days: days[refOf(symbol)] ?? [
          { date: '2026-11-12', prevClose: 100, points: [{ clock: '09:30', price: 100, cumAmount: 1 }] },
        ],
      }),
    } as Pick<Tencent, 'days'> as Tencent
    return createIntraday({ tencent, now: () => Date.parse('2026-11-12T02:00:00Z') })
  }

  it('五个都有、同一天：五个指数的行都在', async () => {
    const table = await intraday({}).query(undefined)
    expect(new Set(table.rows.map((row) => row.symbol))).toEqual(
      new Set(['000001.XSHG', '399001.XSHE', '399006.XSHE', '000688.XSHG', '399106.XSHE']),
    )
  })

  it('缺一个（深证综指没有点）：整张失败、写出是哪一个，不回四个的残表（两市成交额会只剩沪市）', async () => {
    const query = intraday({ '399106.XSHE': [{ date: '2026-11-12', prevClose: 100, points: [] }] }).query(undefined)
    await expect(query).rejects.toThrow(UpstreamError)
    await expect(query).rejects.toThrow('399106.XSHE')
  })

  it('有一个最近一天是别的日子：整张失败、写出是哪一个和哪天，不把两天的线拼在一起', async () => {
    const stale = [{ date: '2026-11-11', prevClose: 100, points: [{ clock: '09:30', price: 100, cumAmount: 1 }] }]
    await expect(intraday({ '000688.XSHG': stale }).query(undefined)).rejects.toThrow('000688.XSHG（2026-11-11）')
  })
})

describe('按日取（#2661）', () => {
  const symbol = { venue: 'XSHG', code: '000001' } as const
  const fetched = () =>
    parseDays(
      payload('sh000001', [
        { date: '20261113', prec: '3700', data: ['0930 3710 1 50', '0931 3690 2 150'] },
        { date: '20261112', prec: '3680', data: ['0930 3680 1 100', '0931 3698.4 2 300'] },
        { date: '20261111', prec: '3660', data: ['0930 3670 1 80'] },
      ]),
      symbol,
    )

  it('写了日子取那一天：基准是那天的昨收，「昨天」是它前一天', () => {
    const rows = intradayRows(symbol, fetched(), '2026-11-12')
    expect(rows.map((row) => [row.clock, row.price, row.prevClose, row.prevCumAmount])).toEqual([
      ['09:30', 3680, 3680, 80],
      ['09:31', 3698.4, 3680, null],
    ])
  })

  it('那一天不在上游给的几天里：空列表，不拿别的日子顶', () => {
    expect(intradayRows(symbol, fetched(), '2026-11-10')).toEqual([])
  })

  it('每分钟成交额是累计额之差，均价按成交额加权；上游不给成交额（北交所）时两列都是空', () => {
    const rows = intradayRows(symbol, fetched(), '2026-11-13')
    expect(rows.map((row) => [row.amount, row.avgPrice])).toEqual([
      [50, 3710],
      [100, 3696.67],
    ])
    const bse = parseDays(
      payload('bj899050', [{ date: '20261113', prec: '1400', data: ['0930 1401 1', '0931 1402 2'] }]),
      { venue: 'BJSE', code: '899050' },
    )
    expect(intradayRows({ venue: 'BJSE', code: '899050' }, bse).map((row) => [row.amount, row.avgPrice])).toEqual([
      [null, null],
      [null, null],
    ])
  })

  it('查询写了上游没有的日子：失败，原因写出上游给到哪几天', async () => {
    const tencent = { days: async () => fetched() } as Pick<Tencent, 'days'> as Tencent
    const source = createIntraday({ tencent, now: () => Date.parse('2026-11-13T08:00:00Z') })
    await expect(source.query('000001.XSHG', '2026-11-10')).rejects.toThrow(
      '腾讯分时只给最近 3 个交易日（2026-11-11 到 2026-11-13），2026-11-10 不在里面',
    )
    await expect(source.query('000001.XSHG', '2026-11-14')).rejects.toThrow('2026-11-14 不是交易日')
    const table = await source.query('000001.XSHG', '2026-11-12')
    expect(table.rows.map((row) => row.clock)).toEqual(['09:30', '09:31'])
  })
})
