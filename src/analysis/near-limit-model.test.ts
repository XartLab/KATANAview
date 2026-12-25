// SPDX-License-Identifier: AGPL-3.0-only
// 「快要封板的票」的纯计算：门槛以内几只、到过这么近的碰没碰到板、往回看时后来怎么样。
import { describe, expect, it } from 'vite-plus/test'
import { nearTrail } from '@katanaview/market/cn-near-limit'
import { NEAR_PICK, nearAt, nearCurve, nearPicked, nearPickOf, nearStocks, snapWithin } from './near-limit-model'

type Point = [number, number | null, number | null]
const row = (name: string, trail: Point[], more: Record<string, unknown> = {}) => ({
  symbol: `${name}.SZ`,
  name,
  limitPercent: 0.1,
  prevStreak: 0,
  trail: JSON.stringify(trail),
  ...more,
})
const END = 20
/** 第 m 分钟的那一刻；门槛 1.5%。 */
const at = (rows: ReturnType<typeof row>[], m: number, within = 1.5) => nearAt(nearStocks(rows, END), m, within)

describe('快要封板的票', () => {
  it('门槛以内的才算，封住的不列；越近越靠前', () => {
    const rows = [
      row('远', [[0, 2.5, 100]]),
      row('近', [[0, 1.2, 100]]),
      row('更近', [[0, 0.3, 100]]),
      row('封着', [
        [0, 2, 100],
        [3, 0, 200],
      ]),
    ]
    const moment = at(rows, 10)
    expect(moment.rows.map((item) => [item.stock.name, item.on])).toEqual([
      ['更近', true],
      ['近', true],
      ['远', false],
    ])
    expect(moment.on).toBe(2)
    expect(moment.just.map(({ stock, minute }) => [stock.name, minute])).toEqual([['封着', 3]])
  })

  it('到过这么近的：碰到板几只、这时还封着几只；开盘就在板上的打开以后才算', () => {
    const rows = [
      row('一字', [[0, 0, 100]]),
      row('没碰到', [
        [0, 2, 100],
        [2, 1, 200],
        [4, null, 300],
      ]),
      row('炸了', [
        [0, 2, 100],
        [2, 0, 200],
        [6, 1, 300],
      ]),
      row('封住', [
        [0, 2, 100],
        [5, 0, 200],
      ]),
    ]
    expect(at(rows, END).came).toEqual({ count: 3, hit: 2, held: 1 })
    expect(at(rows, 2).came).toEqual({ count: 2, hit: 1, held: 1 })
    expect(at(rows, END)).toMatchObject({ on: 1, again: 1 })
  })

  it('往回看：写它后来第几分钟碰到板、最后封没封住；不知道的以后不混进这一刻的数', () => {
    const rows = [
      row('封住', [
        [0, 1, 100],
        [8, 0, 200],
      ]),
      row('又开了', [
        [0, 1, 100],
        [9, 0, 200],
        [12, 1, 300],
      ]),
      row('没碰到', [[0, 1, 100]]),
    ]
    const moment = at(rows, 5)
    expect(Object.fromEntries(moment.rows.map((item) => [item.stock.name, item.later]))).toEqual({
      封住: { hit: 8, sealed: 8 },
      又开了: { hit: 9, sealed: null },
      没碰到: { hit: null, sealed: null },
    })
    expect(moment.came.hit).toBe(0)
    expect(moment.rows.every((item) => !item.touched)).toBe(true)
  })

  it('碰一下打开、后来才封住：写最后封上的那一分钟，不拿第一次碰板的当', () => {
    const rows = [
      row('甲', [
        [0, 1, 100],
        [4, 0, 200],
        [6, 1, 300],
        [15, 0, 400],
      ]),
    ]
    expect(at(rows, 2).rows[0]!.later).toEqual({ hit: 4, sealed: 15 })
  })

  it('开盘就在板上、后来打开的：打开以后算到过这么近，再碰才算碰到板', () => {
    const rows = [
      row('甲', [
        [0, 0, 100],
        [5, 1, 200],
        [12, 0, 300],
      ]),
    ]
    expect(at(rows, 3).came).toEqual({ count: 0, hit: 0, held: 0 })
    expect(at(rows, 8)).toMatchObject({ on: 1, again: 1, came: { count: 1, hit: 0, held: 0 } })
    expect(at(rows, END).came).toEqual({ count: 1, hit: 1, held: 1 })
  })

  it('一分钟之内碰了一下：看最新时算碰到板，往回看不提前说', () => {
    const rows = [row('甲', [[0, 1, 100]], { high: 11, limitPrice: 11 })]
    expect(at(rows, END).came).toEqual({ count: 1, hit: 1, held: 0 })
    expect(at(rows, END).rows[0]!.touched).toBe(true)
    expect(at(rows, 5).came.hit).toBe(0)
    expect(at([row('乙', [[0, 1, 100]], { high: 10.99, limitPrice: 11 })], END).came.hit).toBe(0)
  })

  it('封了很久再打开、很远再冲上来：量能不把那一段的成交算进近 3 分钟', () => {
    const even = (gapOf: (m: number) => number) =>
      nearTrail(
        Array.from({ length: END + 1 }, (_, m) => ({
          minute: m,
          price: 11 / (1 + gapOf(m) / 100),
          amount: (m + 1) * 100,
        })),
        11,
      ) as unknown as Point[]
    const opened = even((m) => (m < 15 ? 0 : 1))
    const rushed = even((m) => (m < 15 ? 20 : 1))
    for (const m of [15, 16, 17, 18])
      for (const { burst } of at([row('甲', opened), row('乙', rushed)], m).rows) expect(burst).toBeCloseTo(1)
  })

  it('量能：近 3 分钟每分钟成交是今天平均的几倍；没有数的不编', () => {
    const steady = Array.from({ length: 11 }, (_, m): Point => [m, 1, (m + 1) * 100])
    const jump = steady.map(([m, gap, sum]): Point => [m, gap, m > 7 ? sum! + (m - 7) * 200 : sum])
    const burst = (points: Point[], m: number) => at([row('甲', points)], m).rows[0]!.burst
    expect(burst(steady, 10)).toBeCloseTo(1)
    expect(burst(jump, 10)).toBeCloseTo(3)
    expect(burst(steady, 3)).toBeNull()
    expect(burst([[0, 1, null]], 10)).toBeNull()
  })

  it('每分钟几只的曲线跟那一刻的数一致', () => {
    const stocks = nearStocks(
      [
        row('甲', [
          [0, 2, 1],
          [4, 1, 2],
          [9, 0, 3],
        ]),
        row('乙', [[6, 1.4, 1]]),
      ],
      END,
    )
    const curve = nearCurve(stocks, END, 1.5)
    expect(curve).toEqual(curve.map((_, m) => nearAt(stocks, m, 1.5).on))
    expect(Math.max(...curve)).toBe(2)
  })

  it('筛选：几板、20% 的、ST；昨天几板不知道的只在「全部」里', () => {
    const [plain, wide, st, unknown, high] = nearStocks(
      [
        row('甲', [[0, 1, 1]]),
        row('乙', [[0, 1, 1]], { limitPercent: 0.2 }),
        row('*ST丙', [[0, 1, 1]], { limitPercent: 0.05 }),
        row('丁', [[0, 1, 1]], { prevStreak: null }),
        row('戊', [[0, 1, 1]], { prevStreak: 4 }),
      ],
      END,
    ) as [never, never, never, never, never]
    const names = (pick: Partial<typeof NEAR_PICK>) =>
      [plain, wide, st, unknown, high]
        .filter((stock) => nearPicked(stock, { ...NEAR_PICK, ...pick }))
        .map((stock: { name: string }) => stock.name)
    expect(names({})).toEqual(['甲', '乙', '丁', '戊'])
    expect(names({ wide: false, st: true })).toEqual(['甲', '*ST丙', '丁', '戊'])
    expect(names({ tier: 1 })).toEqual(['甲', '乙'])
    expect(names({ tier: 3 })).toEqual(['戊'])
  })

  it('存下来的设置坏了就用默认；门槛对齐到 0.1，不出界', () => {
    expect(nearPickOf({ within: 'x', tier: 9, st: 1, wide: null })).toEqual(NEAR_PICK)
    expect([snapWithin(1.26), snapWithin(-1), snapWithin(99)]).toEqual([1.3, 0.2, 3])
  })
})
