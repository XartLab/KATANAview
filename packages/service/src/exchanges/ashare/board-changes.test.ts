// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动（#2423）：个股异动按板块成分按分钟聚合——哪一分钟、哪个板块、几只、偏多还是偏空、龙头是谁；取不到成分的板块写进来源里。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { CN_CHANGE_TYPES } from '@katanaview/market/wire/cn/changes'
import { aggregateBoardChanges, BOARD_TOP, createBoardChanges, MIN_STOCKS } from './board-changes.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 北京时间 hh:mm:ss（2026-10-26）→ 毫秒。 */
const at = (clock: string) => utc(`2026-10-26T${clock}`) - 8 * 3_600_000

const change = (clock: string, symbol: string, type: string, changePercent: number): DatasetRow => ({
  time: at(clock),
  symbol,
  name: `名${symbol}`,
  type,
  changePercent,
})
const board = (code: string, symbols: string[]) => ({ code, name: `板块${code}`, symbols: new Set(symbols) })

describe('按分钟聚合', () => {
  const rows = [
    change('09:35:05', 'a', 'rocket_launch', 4),
    change('09:35:20', 'b', 'quick_rebound', 6),
    change('09:35:50', 'c', 'large_buy', 2),
    change('09:35:55', 'd', 'high_dive', -3),
    // 同一只票同一分钟两条只算一只。
    change('09:35:58', 'a', 'large_buy', 5),
    change('09:36:10', 'a', 'rocket_launch', 7),
  ]

  it('同一分钟至少 3 只成分股异动才算一次板块异动；一只票在两个板块里就算两边', () => {
    const out = aggregateBoardChanges(rows, [board('x', ['a', 'b', 'c']), board('y', ['a', 'd'])])
    expect(MIN_STOCKS).toBe(3)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ boardCode: 'x', board: '板块x', clock: '09:35', stocks: 3, direction: 'up' })
    expect(out[0]!.time).toBe(at('09:35:00'))
  })

  it('平均涨跌幅取这一分钟异动那几条的平均；龙头是涨跌幅绝对值最大的一只；主类型是出现最多的', () => {
    const [event] = aggregateBoardChanges(rows, [board('x', ['a', 'b', 'c'])])
    // 4、6、2、5 四条的平均 = 4.25。
    expect(event).toMatchObject({ changePercent: 4.25, leaderSymbol: 'b', leaderName: '名b' })
    // rocket_launch、quick_rebound、large_buy 各 1、large_buy 2 条：large_buy。
    expect(event!.type).toBe('large_buy')
  })

  it('偏空类多就是 down，多空条数相等是 mixed（方向按 CN_CHANGE_TYPES 的 side 字段）', () => {
    const downs = [
      change('10:00:00', 'a', 'high_dive', -3),
      change('10:00:10', 'b', 'accelerate_down', -4),
      change('10:00:20', 'c', 'large_sell', -2),
    ]
    expect(aggregateBoardChanges(downs, [board('x', ['a', 'b', 'c'])])[0]!.direction).toBe('down')
    const mixed = [
      change('10:00:00', 'a', 'high_dive', -3),
      change('10:00:10', 'b', 'rocket_launch', 4),
      change('10:00:20', 'c', 'large_sell', -2),
      change('10:00:30', 'd', 'large_buy', 2),
    ]
    expect(aggregateBoardChanges(mixed, [board('x', ['a', 'b', 'c', 'd'])])[0]!.direction).toBe('mixed')
  })

  it('CN_CHANGE_TYPES 每类都有明确的 side，偏多偏空各 11 类，涨停封板偏多、跌停封板偏空', () => {
    const side = new Map(CN_CHANGE_TYPES.map((type) => [type.id, type.side]))
    expect(CN_CHANGE_TYPES.filter((type) => type.side === 'up')).toHaveLength(11)
    expect(CN_CHANGE_TYPES.filter((type) => type.side === 'down')).toHaveLength(11)
    expect(side.get('limit_up_seal')).toBe('up')
    expect(side.get('limit_down_seal')).toBe('down')
  })

  it('最新的在前；同一分钟里涨跌幅绝对值大的板块在前', () => {
    const two = [
      change('09:31:00', 'a', 'rocket_launch', 2),
      change('09:31:01', 'b', 'rocket_launch', 2),
      change('09:31:02', 'c', 'rocket_launch', 2),
      change('09:40:00', 'a', 'rocket_launch', 9),
      change('09:40:01', 'b', 'rocket_launch', 9),
      change('09:40:02', 'c', 'rocket_launch', 9),
      change('09:40:03', 'd', 'rocket_launch', 1),
      change('09:40:04', 'e', 'rocket_launch', 1),
      change('09:40:05', 'f', 'rocket_launch', 1),
    ]
    const out = aggregateBoardChanges(two, [board('weak', ['d', 'e', 'f']), board('strong', ['a', 'b', 'c'])])
    expect(out.map((row) => `${row.clock} ${row.boardCode}`)).toEqual(['09:40 strong', '09:40 weak', '09:31 strong'])
  })
})

describe('取一次', () => {
  const table = (rows: DatasetRow[]): DatasetTable => ({
    dataset: 'cn.changes',
    asOf: at('15:00:00'),
    availableAt: at('15:00:00'),
    source: { provider: 'eastmoney', fallback: false },
    rows,
  })
  const members = (symbols: string[]): DatasetTable => ({
    dataset: 'cn.boardMembers',
    asOf: 0,
    availableAt: 0,
    source: { provider: 'sina', fallback: false },
    rows: symbols.map((symbol) => ({ symbol })),
  })

  it('涨幅前 BOARD_TOP 个加跌幅前 BOARD_TOP 个板块的成分，中间的不取；领跌板块的异动也出得来；没取到成分的不参与，数量与名字写进来源', async () => {
    const asked: string[] = []
    const total = BOARD_TOP * 2 + 3
    const boards = Array.from({ length: total }, (_, index) => ({
      code: `b${index}`,
      name: `板块${index}`,
      changePercent: 20 - index,
    }))
    const last = `b${total - 1}`
    const source = createBoardChanges({
      now: () => at('15:10:00'),
      changes: async () =>
        table([
          change('09:35:00', 'a', 'rocket_launch', 4),
          change('09:35:01', 'b', 'rocket_launch', 4),
          change('09:35:02', 'c', 'rocket_launch', 4),
          change('10:05:00', 'x', 'accelerate_down', -4),
          change('10:05:01', 'y', 'accelerate_down', -4),
          change('10:05:02', 'z', 'accelerate_down', -4),
        ]),
      boards: async () => [...boards].reverse(),
      members: async (code) => {
        asked.push(code)
        if (code === 'b1') throw new Error('新浪限频')
        if (code === 'b0') return members(['a', 'b', 'c'])
        if (code === last) return members(['x', 'y', 'z'])
        return members(['none'])
      },
    })
    const result = await source.query()
    expect(asked).toHaveLength(BOARD_TOP * 2)
    expect(asked).toContain(`b${BOARD_TOP - 1}`)
    expect(asked).not.toContain(`b${BOARD_TOP}`)
    expect(asked).toContain(`b${total - BOARD_TOP}`)
    expect(asked).not.toContain(`b${total - BOARD_TOP - 1}`)
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]).toMatchObject({ boardCode: last, stocks: 3, direction: 'down' })
    expect(result.rows[1]).toMatchObject({ boardCode: 'b0', stocks: 3, direction: 'up' })
    expect(result.source.incomplete).toBe('1 个板块没取到成分，不参与聚合：板块1')
    expect(result.asOf).toBe(at('15:00:00'))
  })
})
