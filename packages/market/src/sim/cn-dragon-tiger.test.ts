// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  CN_DRAGON_TIGER,
  CN_DRAGON_TIGER_DATASETS,
  CN_DRAGON_TIGER_SEAT_TRADES,
  CN_DRAGON_TIGER_SEATS,
} from '../wire/cn/dragon-tiger'
import { WireError } from '../wire/protocol'
import { querySimCnDragonTiger, simCnDragonTigerSpecs } from './cn-dragon-tiger'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
  )

describe('模拟龙虎榜（#628）', () => {
  it('能力声明四个数据集，编号与真实源一样', () => {
    expect(simCnDragonTigerSpecs().map((spec) => spec.id)).toEqual([
      'cn.dragonTiger',
      'cn.dragonTigerSeats',
      'cn.dragonTigerDay',
      'cn.dragonTigerStocks',
      'cn.dragonTigerSeatTrades',
    ])
    expect(CN_DRAGON_TIGER_DATASETS.slice(0, 2)).toEqual([CN_DRAGON_TIGER, CN_DRAGON_TIGER_SEATS])
  })

  it('列和标准定义一一对上；同一天取两次逐项相等；品种是模拟 A 股', async () => {
    for (const [definition, params] of [
      [CN_DRAGON_TIGER, { date: '2026-10-22' }],
      [CN_DRAGON_TIGER_SEATS, { date: '2026-10-22', symbol: '605990.XSHG' }],
    ] as const) {
      const first = await querySimCnDragonTiger(clock, definition.id, params)
      expect(await querySimCnDragonTiger(clock, definition.id, params)).toEqual(first)
      expect(first.rows.length).toBeGreaterThan(0)
      for (const row of first.rows) {
        expect(Object.keys(row).sort()).toEqual(definition.fields.map((field) => field.name).sort())
        expect(row.symbol).toMatch(/\.(XSHG|XSHE|BJSE)$/)
      }
    }
  })

  it('同股两条上榜原因是两行；席位买卖各五个，机构专用单独标', async () => {
    const board = await querySimCnDragonTiger(clock, 'cn.dragonTiger', {})
    expect(board.rows.filter((row) => row.symbol === '605990.XSHG').map((row) => row.reason)).toHaveLength(2)
    const seats = await querySimCnDragonTiger(clock, 'cn.dragonTigerSeats', { symbol: '605990.XSHG' })
    // 两条上榜原因各一组买卖前五。
    expect(seats.rows.filter((row) => row.side === 'buy')).toHaveLength(10)
    expect(seats.rows.filter((row) => row.side === 'sell' && row.reason === board.rows[0]!.reason)).toHaveLength(5)
    // 两条上榜原因各一组：机构专用在买入榜第 1、第 4。
    expect(seats.rows.filter((row) => row.institution).map((row) => [row.side, row.rank])).toEqual([
      ['buy', 1],
      ['buy', 4],
      ['buy', 1],
      ['buy', 4],
    ])
    const none = await querySimCnDragonTiger(clock, 'cn.dragonTigerSeats', { symbol: '605991.XSHG' })
    expect(none.rows).toEqual([])
  })

  it('取不到的情形照真实源：周末 non_trading_day、还没到 not_ready、参数不对 invalid_request', async () => {
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.dragonTiger', { date: '2026-10-17' }))).toBe(
      'non_trading_day',
    )
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.dragonTiger', { date: '2026-10-27' }))).toBe('not_ready')
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.dragonTigerSeats', {}))).toBe('invalid_request')
    // 联动的是别的市场的品种（图表默认的加密品种）：一句人话，不是校验库的英文正则（#2663）。
    const crypto = await querySimCnDragonTiger(clock, 'cn.dragonTigerSeats', { symbol: 'SIM1USDT-PERP.SIM' }).catch(
      (error: unknown) => error,
    )
    expect(crypto).toBeInstanceOf(WireError)
    expect((crypto as WireError).message).toContain('SIM1USDT-PERP.SIM')
    expect((crypto as WireError).message).not.toMatch(/pattern/)
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.nothing', {}))).toBe('not_found')
  })

  it('全日席位与上榜个股（#2463）：两只上榜票各一行个股；两条上榜原因的那只只算一条；席位里有机构、北向与营业部', async () => {
    const day = await querySimCnDragonTiger(clock, 'cn.dragonTigerDay', {})
    expect(new Set(day.rows.map((row) => row.kind))).toEqual(new Set(['institution', 'northbound', 'branch']))
    const stocks = await querySimCnDragonTiger(clock, 'cn.dragonTigerStocks', {})
    expect(stocks.rows.map((row) => row.symbol)).toEqual([
      '605990.XSHG',
      '689990.XSHG',
      '004998.XSHE',
      '309790.XSHE',
      '004997.XSHE',
      '920999.BJSE',
    ])
    // 第一只 2 连板、第三只首板，别的不在涨停池里。
    expect(stocks.rows.map((row) => [row.sealed, row.streak])).toEqual([
      [true, 2],
      [false, null],
      [true, 1],
      [false, null],
      [false, null],
      [false, null],
    ])
    // 第一只的 B2 在买卖两边都上了榜：全日席位里只有一行，带两个名次。
    const twice = day.rows.filter((row) => row.symbol === '605990.XSHG' && row.seatCode === '90002')
    expect(twice.map((row) => [row.buyRank, row.sellRank, row.netAmount])).toEqual([[3, 2, 0]])
    expect(stocks.rows.every((row) => typeof row.seats === 'string' && row.seats.includes('"kind"'))).toBe(true)
    expect(Object.keys(stocks.rows[0]!)).toEqual(
      CN_DRAGON_TIGER_DATASETS.find((item) => item.id === 'cn.dragonTigerStocks')!.fields.map((field) => field.name),
    )
  })

  it('席位透视（#2663）：不写营业部是空表；写了是它近五个模拟交易日的上榜，每天那几行跟那天的全日席位对得上、天天不一样，新的在前', async () => {
    expect((await querySimCnDragonTiger(clock, 'cn.dragonTigerSeatTrades', {})).rows).toEqual([])
    const trades = await querySimCnDragonTiger(clock, 'cn.dragonTigerSeatTrades', { seat: '90001' })
    const dates = [...new Set(trades.rows.map((row) => row.date))]
    expect(dates).toEqual(['2026-10-22', '2026-10-21', '2026-10-20', '2026-10-19', '2026-10-16'])
    // 每一天都跟那天的全日席位对得上（点日期翻过去看到的一样）；往前的日子换了一份榜，不是同一份。
    const pick = (row: Record<string, unknown>) => [row.symbol, row.netAmount]
    const nets: string[] = []
    for (const date of dates) {
      const day = await querySimCnDragonTiger(clock, 'cn.dragonTigerDay', { date })
      const mine = trades.rows.filter((row) => row.date === date).map(pick)
      expect(mine).toEqual(day.rows.filter((row) => row.seatCode === '90001').map(pick))
      nets.push(JSON.stringify(mine))
    }
    expect(new Set(nets).size).toBe(dates.length)
    for (const row of trades.rows)
      expect(Object.keys(row).sort()).toEqual(CN_DRAGON_TIGER_SEAT_TRADES.fields.map((field) => field.name).sort())
  })
})
