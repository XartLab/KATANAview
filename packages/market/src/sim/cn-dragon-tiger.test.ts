// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_DRAGON_TIGER, CN_DRAGON_TIGER_DATASETS, CN_DRAGON_TIGER_SEATS } from '../wire/cn/dragon-tiger'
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
  it('能力声明两个数据集，编号与真实源一样', () => {
    expect(simCnDragonTigerSpecs().map((spec) => spec.id)).toEqual(['cn.dragonTiger', 'cn.dragonTigerSeats'])
    expect(CN_DRAGON_TIGER_DATASETS).toEqual([CN_DRAGON_TIGER, CN_DRAGON_TIGER_SEATS])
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
    expect(seats.rows.filter((row) => row.side === 'buy')).toHaveLength(5)
    expect(seats.rows.filter((row) => row.side === 'sell')).toHaveLength(5)
    expect(seats.rows.filter((row) => row.institution).map((row) => [row.side, row.rank])).toEqual([
      ['buy', 1],
      ['sell', 2],
    ])
    const none = await querySimCnDragonTiger(clock, 'cn.dragonTigerSeats', { symbol: '309790.XSHE' })
    expect(none.rows).toEqual([])
  })

  it('取不到的情形照真实源：周末 non_trading_day、还没到 not_ready、参数不对 invalid_request', async () => {
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.dragonTiger', { date: '2026-10-17' }))).toBe(
      'non_trading_day',
    )
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.dragonTiger', { date: '2026-10-27' }))).toBe('not_ready')
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.dragonTigerSeats', {}))).toBe('invalid_request')
    expect(await reasonOf(querySimCnDragonTiger(clock, 'cn.nothing', {}))).toBe('not_found')
  })
})
