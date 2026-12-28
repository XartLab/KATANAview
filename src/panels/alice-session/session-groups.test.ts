// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { ChatSessionSummary } from '../../connections/agent/chat-backend'
import { clockOf, groupSessions } from './session-groups'

const row = (id: string, updatedAt: string): ChatSessionSummary => ({
  session: { wsId: 'builtin', sessionId: id },
  title: id,
  titled: false,
  createdAt: Date.parse(updatedAt),
  updatedAt: Date.parse(updatedAt),
  messages: 2,
  phase: 'idle',
  agent: 'fixture/fixture-1',
  match: null,
})

describe('会话按北京时间的日期分组（#3022）', () => {
  // 2026-10-08 周四 北京时间 10:00；10-01 到 10-07 是国庆休市。
  const now = Date.parse('2026-10-08T10:00:00+08:00')

  it('今天、昨天、更早；最后更新的在前；同一天的连在一组', () => {
    const groups = groupSessions(
      [
        row('old', '2026-09-30T15:00:00+08:00'),
        row('today-1', '2026-10-08T09:00:00+08:00'),
        row('yesterday', '2026-10-07T21:00:00+08:00'),
        row('today-2', '2026-10-08T09:30:00+08:00'),
      ],
      now,
    )
    expect(groups.map((group) => [group.date, group.relation, group.rows.map((r) => r.title)])).toEqual([
      ['2026-10-08', 'today', ['today-2', 'today-1']],
      ['2026-10-07', 'yesterday', ['yesterday']],
      ['2026-09-30', null, ['old']],
    ])
  })

  it('日期按北京时间算：UTC 的前一天晚上 16 点以后是北京的第二天', () => {
    const [group] = groupSessions([row('a', '2026-10-07T16:30:00Z')], now)
    expect(group!.date).toBe('2026-10-08')
    expect(clockOf(Date.parse('2026-10-07T16:30:00Z'))).toBe('00:30')
  })

  it('非交易日标出来：国庆休市、周末；交易日不标；不是今年的写年份', () => {
    const groups = groupSessions(
      [
        row('holiday', '2026-10-05T12:00:00+08:00'),
        row('weekend', '2026-09-27T12:00:00+08:00'),
        row('trading', '2026-09-30T12:00:00+08:00'),
        row('last-year', '2025-12-31T12:00:00+08:00'),
      ],
      now,
    )
    const by = Object.fromEntries(groups.map((group) => [group.rows[0]!.title, group]))
    expect(by.holiday).toMatchObject({ tradingDay: false, weekday: 1, sameYear: true })
    expect(by.weekend).toMatchObject({ tradingDay: false, weekday: 0 })
    expect(by.trading).toMatchObject({ tradingDay: true, weekday: 3 })
    expect(by['last-year']).toMatchObject({ sameYear: false, tradingDay: true })
  })

  it('空表是空组', () => {
    expect(groupSessions([], now)).toEqual([])
  })
})
