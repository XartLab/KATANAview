// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { lanesAt, laneStocks, placeTags, themeLanes } from './theme-lanes-model'

const at = (clock: string) => Date.parse(`2026-12-25T${clock}:00+08:00`)
const row = (symbol: string, clock: string, reasons: string) => ({
  symbol,
  name: symbol,
  firstSealedAt: at(clock),
  reasons,
  streakLabel: '8天4板',
  opens: 0,
})
const ROWS = [
  row('a', '10:00', '机器人+军工'),
  row('b', '09:35', '机器人'),
  row('c', '14:00', '机器人+算力'),
  row('d', '09:40', '算力'),
  row('e', '09:31', '白酒'),
]
const stocks = laneStocks(ROWS, [
  { symbol: 'a', streak: 3 },
  { symbol: 'b', streak: 1 },
  { symbol: 'c' },
  { symbol: 'd' },
  { symbol: 'e' },
])

describe('题材龙头的数', () => {
  it('连板数取涨停池的，不拿「8天4板」当 4 连板；池子没写几板的当首板', () => {
    expect(Object.fromEntries(stocks.map((stock) => [stock.code, stock.streak]))).toEqual({
      a: 3,
      b: 1,
      c: 1,
      d: 1,
      e: 1,
    })
  })

  it('集合竞价封上的摆在开盘那一分钟，记着是竞价', () => {
    const [early] = laneStocks([row('z', '09:25', '机器人')], [])
    expect(early).toMatchObject({ minute: 0, auction: true })
    expect(stocks.every((stock) => !stock.auction)).toBe(true)
  })

  it('两只以上的题材各一条，其余的票合成最后一条；带上最近 5 天的只数', () => {
    const lanes = themeLanes(stocks, [{ theme: '机器人', day1: 1, day2: null, day3: 0, day4: 2, day5: 3 }])
    expect(lanes.map((lane) => [lane.theme, lane.stocks.map((stock) => stock.code).join('')])).toEqual([
      ['机器人', 'bac'],
      ['算力', 'dc'],
      [null, 'e'],
    ])
    expect(lanes[0]!.days).toEqual([1, null, 0, 2, 3])
  })

  it('往回看：只数、带头的、后来又跟上几只都按那一分钟算；还没封的题材不列', () => {
    const lanes = themeLanes(stocks, [])
    const early = lanesAt(lanes, 7)
    expect(early.map((item) => [item.lane.theme, item.sealed.length, item.later])).toEqual([
      ['机器人', 1, 2],
      [null, 1, 0],
    ])
    expect(early[0]!.leader!.code).toBe('b')
    // 10:00 之后带头的换成 3 连板的那只。
    expect(lanesAt(lanes, 30)[0]!.leader!.code).toBe('a')
  })
})

describe('名字怎么摆', () => {
  it('挤在一起的换行，行数用完往右挪，名字不盖名字；再放不下的计数', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ ...stocks[0]!, code: `${index}`, minute: 0 }))
    const placed = placeTags(
      many,
      150,
      2,
      () => 0,
      () => 60,
    )
    expect(placed.tags.map((tag) => [tag.line, tag.x])).toEqual([
      [0, 0],
      [1, 0],
      [0, 66],
      [1, 66],
    ])
    expect(placed.rest).toBe(2)
  })

  it('靠右边的往左收，不伸出去', () => {
    const { tags } = placeTags(
      [stocks[0]!],
      100,
      2,
      () => 95,
      () => 40,
    )
    expect(tags[0]!.x).toBe(60)
  })
})
