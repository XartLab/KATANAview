// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { InboxEntry, InboxFacts } from '../connections/inbox'
import { ageOf, filterRows, freshRows, kindCounts, monitorKind, monitorRows } from './monitor-feed'

const MIN = 60_000
let serial = 0
const entry = (source: string, ts: number, facts?: InboxFacts, read = false): InboxEntry => ({
  id: `e${(serial += 1)}`,
  ts,
  source,
  body: 'x',
  files: [],
  readAt: read ? ts : null,
  origin: { kind: 'manual' },
  ...(facts ? { facts } : {}),
})
const cn = (kind: string, subject: string, ts: number, extra: Partial<InboxFacts> = {}, read = false) =>
  entry('cn-watch', ts, { kind: `cn.${kind}`, subject, name: '模拟 A 股', ...extra }, read)
const always = () => true

describe('认类型', () => {
  it('两个来源、带要点、事件码认得的才算；别的来源、没有要点的旧条目、不认识的码都是 null', () => {
    expect(monitorKind(cn('limit_up', '605990.XSHG', 1))).toBe('limit_up')
    expect(monitorKind(cn('board', 'BK0475', 1))).toBe('board')
    expect(monitorKind(entry('alerts', 1, { kind: 'alert.price', subject: 'SIM1' }))).toBe('alert')
    expect(monitorKind(entry('alerts', 1))).toBeNull()
    expect(monitorKind(entry('service', 1, { kind: 'cn.limit_up', subject: 'X' }))).toBeNull()
    expect(monitorKind(cn('dive', 'X', 1))).toBeNull()
  })
})

describe('合并与排序', () => {
  it('同票同类合成一行：次数、最早与最近的时刻、最近一次的数值、没读的条目；最近发生的在上', () => {
    const rows = monitorRows(
      [
        cn('limit_up', '605990.XSHG', 10 * MIN, { changePercent: 10, price: 11 }),
        cn('limit_up', '605990.XSHG', 40 * MIN, { changePercent: 9.98, price: 10.99 }, true),
        cn('limit_up', '605990.XSHG', 25 * MIN, { changePercent: 9.5 }),
        cn('limit_broken', '605990.XSHG', 30 * MIN, { changePercent: 8.7 }),
        cn('rocket', '309790.XSHE', 5 * MIN, { changePercent: 6.5 }),
      ],
      always,
    )
    expect(rows.map((row) => [row.kind, row.subject, row.count])).toEqual([
      ['limit_up', '605990.XSHG', 3],
      ['limit_broken', '605990.XSHG', 1],
      ['rocket', '309790.XSHE', 1],
    ])
    const [top] = rows
    expect(top).toMatchObject({
      at: 40 * MIN,
      first: 10 * MIN,
      changePercent: 9.98,
      price: 10.99,
      code: '605990',
      direction: 'up',
    })
    expect(rows[1]?.direction).toBe('up')
    expect(top!.unread).toHaveLength(2)
  })

  it('只留今天的；同一刻按类型的次序；色调：炸板跌色，其余异动涨色，告警一律是告警色、方向只记在 direction', () => {
    const rows = monitorRows(
      [
        entry('alerts', 5 * MIN, { kind: 'alert.price', subject: 'SIM1', detail: '上穿 1', direction: 'up' }),
        entry('alerts', 5 * MIN, { kind: 'alert.price', subject: 'SIM2', detail: '穿越 1' }),
        cn('limit_broken', 'A.XSHG', 5 * MIN),
        cn('limit_up', 'B.XSHG', 5 * MIN),
        cn('board', 'BK0475', 5 * MIN, { name: '半导体' }),
        cn('limit_up', 'OLD.XSHG', -MIN),
      ],
      (time) => time >= 0,
    )
    expect(rows.map((row) => [row.kind, row.tone, row.direction])).toEqual([
      ['limit_up', 'up', undefined],
      ['limit_broken', 'down', undefined],
      ['board', 'up', undefined],
      ['alert', 'alert', 'up'],
      ['alert', 'alert', undefined],
    ])
    // 板块异动不换联动品种；告警的名字缺了用代码，不另写代码（名字就是代码）。
    expect(rows.find((row) => row.kind === 'board')).toMatchObject({ linkable: false, name: '半导体' })
    expect(rows.filter((row) => row.kind !== 'board').every((row) => row.linkable)).toBe(true)
    expect(rows.find((row) => row.subject === 'SIM2')).toMatchObject({ name: 'SIM2', code: '' })
  })
})

describe('筛选', () => {
  const rows = monitorRows(
    [
      cn('limit_up', 'A.XSHG', 1),
      cn('limit_up', 'A.XSHG', 2),
      cn('limit_up', 'B.XSHG', 3),
      entry('alerts', 4, { kind: 'alert.price', subject: 'SIM1' }),
    ],
    always,
  )
  it('筛选条上写事件次数（不是行数），按类型的次序，今天没有的类型不列', () => {
    expect(kindCounts(rows)).toEqual([
      { kind: 'limit_up', count: 3 },
      { kind: 'alert', count: 1 },
    ])
  })
  it('null 是全部；选了一类只留那一类', () => {
    expect(filterRows(rows, null)).toHaveLength(3)
    expect(filterRows(rows, 'alert').map((row) => row.subject)).toEqual(['SIM1'])
    expect(filterRows(rows, 'board')).toEqual([])
  })
})

describe('时间与新行', () => {
  it('不到一分钟（含钟差成负数）是刚刚，一小时内写分钟，再往上写小时', () => {
    expect(ageOf(1000, 1000 + 59_999)).toEqual({ unit: 'now' })
    expect(ageOf(5000, 0)).toEqual({ unit: 'now' })
    expect(ageOf(0, 12 * MIN + 5)).toEqual({ unit: 'm', value: 12 })
    expect(ageOf(0, 125 * MIN)).toEqual({ unit: 'h', value: 2 })
  })
  it('第一轮没有新行；之后上一轮没有的 id 是新的', () => {
    const rows = monitorRows([cn('limit_up', 'A.XSHG', 1), cn('rocket', 'B.XSHG', 2)], always)
    expect(freshRows(null, rows).size).toBe(0)
    expect([...freshRows(new Set(['limit_up|A.XSHG']), rows)]).toEqual(['rocket|B.XSHG'])
  })
})
