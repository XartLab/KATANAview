// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import {
  candidatesOf,
  MEMBER_REFRESH_MS,
  memberInputs,
  needsRound,
  runLimited,
  streaksOf,
} from './board-strength-model'

const board = (code: string, changePercent: number | null) => ({ code, name: `板块${code}`, changePercent })

describe('概念强度取哪些板块、什么时候重取', () => {
  it('取涨幅最高与最低各 n 个（不重复），涨跌幅缺的不进；联动组选着的板块追加在后面', () => {
    const rows = [board('a', 1), board('b', -3), board('c', 5), board('d', null), board('e', 0), board('f', 2)]
    expect(candidatesOf(rows, null, 2).map((item) => item.code)).toEqual(['c', 'f', 'e', 'b'])
    expect(candidatesOf(rows, '板块d', 2).map((item) => item.code)).toEqual(['c', 'f', 'e', 'b', 'd'])
    // 板块少于 2n 个时不重复。
    expect(candidatesOf(rows.slice(0, 3), null, 2).map((item) => item.code)).toEqual(['c', 'a', 'b'])
    expect(candidatesOf([], '板块x', 2)).toEqual([])
  })

  it('新一轮：还没有、换了类型、换了一天、或数据时刻差满 5 分钟（往回拨也算）', () => {
    const at = Date.parse('2026-10-22T10:00:00+08:00')
    const round = { id: 1, type: 'concept' as const, asOf: at }
    expect(needsRound(null, 'concept', at)).toBe(true)
    expect(needsRound(round, 'industry', at)).toBe(true)
    expect(needsRound(round, 'concept', at + 60_000)).toBe(false)
    expect(needsRound(round, 'concept', at + MEMBER_REFRESH_MS)).toBe(true)
    expect(needsRound(round, 'concept', at - MEMBER_REFRESH_MS)).toBe(true)
    expect(needsRound(round, 'concept', Date.parse('2026-10-21T10:00:00+08:00'))).toBe(true)
  })

  it('成分行换成算分的输入：连板数按涨停标记与涨停池取，缺的不写 0', () => {
    const streaks = streaksOf([
      { symbol: 'A', streak: 3 },
      { symbol: 'Z', streak: null },
    ])
    const rows: DatasetRow[] = [
      { symbol: 'A', name: '甲', changePercent: 10, turnoverRate: 5, amount: 1e8, floatMarketCap: 1e9, limitUp: true },
      { symbol: 'B', name: '乙', changePercent: 1, limitUp: false },
      { symbol: 'C', name: '丙', changePercent: 10, limitUp: true },
      { symbol: 'D', name: '丁', changePercent: null, limitUp: null },
    ]
    const inputs = memberInputs(rows, streaks)
    expect(inputs.map((item) => item.streak)).toEqual([3, 0, null, null])
    expect(inputs.map((item) => item.volumeRatio)).toEqual([null, null, null, null])
    expect(inputs[0]).toMatchObject({ changePercent: 10, turnoverRate: 5, amount: 1e8, floatMarketCap: 1e9 })
    // 涨停池没取到：涨停的票连板数是缺，没涨停的仍是 0。
    expect(memberInputs(rows, null).map((item) => item.streak)).toEqual([null, 0, null, null])
  })

  it('限并发：同时最多 limit 个；中止后不再起新的', async () => {
    let running = 0
    let peak = 0
    const done: number[] = []
    const controller = new AbortController()
    await runLimited(
      [1, 2, 3, 4, 5],
      2,
      async (item) => {
        running++
        peak = Math.max(peak, running)
        await Promise.resolve()
        running--
        done.push(item)
        if (item === 3) controller.abort()
      },
      controller.signal,
    )
    expect(peak).toBe(2)
    expect(done).toEqual([1, 2, 3, 4])
  })
})
