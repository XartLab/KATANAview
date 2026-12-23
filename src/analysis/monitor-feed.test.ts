// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertTrigger } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import type { InboxEntry, InboxFacts } from '../connections/agent/inbox'
import { ageOf, alertDirection, filterRows, freshRows, kindCounts, monitorRows } from './monitor-feed'

const MIN = 60_000
let serial = 0
const cn = (kind: string, subject: string, ts: number, extra: Partial<InboxFacts> = {}, read = false): InboxEntry => ({
  id: `e${(serial += 1)}`,
  ts,
  source: 'cn-watch',
  body: 'x',
  files: [],
  readAt: read ? ts : null,
  origin: { kind: 'manual' },
  facts: { kind: `cn.${kind}`, subject, name: '模拟 A 股', ...extra },
})
const fired = (symbol: string, at: number, condition: AlertCondition = 'above', last = 10): AlertTrigger => ({
  id: `t${(serial += 1)}`,
  alert: 'a1',
  symbol,
  at,
  last,
  condition,
  price: 9.5,
  upper: null,
  window: null,
})
const always = () => true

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
      [],
      always,
    )
    expect(rows.map((row) => [row.kind, row.subject, row.count])).toEqual([
      ['limit_up', '605990.XSHG', 3],
      ['limit_broken', '605990.XSHG', 1],
      ['rocket', '309790.XSHE', 1],
    ])
    expect(rows[0]).toMatchObject({
      at: 40 * MIN,
      first: 10 * MIN,
      changePercent: 9.98,
      price: 10.99,
      code: '605990',
      direction: 'up',
    })
    expect(rows[0]!.unread).toHaveLength(2)
  })

  it('告警触发与异动混排：同品种的告警合成一行，数值写最近一次的条件与成交价', () => {
    const rows = monitorRows(
      [cn('limit_up', 'A.XSHG', 20 * MIN)],
      [fired('SIM1', 5 * MIN, 'above', 10), fired('SIM1', 30 * MIN, 'below', 9), fired('SIM2', 10 * MIN, 'cross')],
      always,
    )
    expect(rows.map((row) => [row.kind, row.subject, row.count])).toEqual([
      ['alert', 'SIM1', 2],
      ['limit_up', 'A.XSHG', 1],
      ['alert', 'SIM2', 1],
    ])
    expect(rows[0]).toMatchObject({
      name: 'SIM1',
      code: '',
      price: 9,
      direction: 'down',
      first: 5 * MIN,
      unread: [],
      rule: { condition: 'below', price: 9.5 },
    })
    expect(rows[2]?.direction).toBeUndefined()
  })

  it('只留今天的；同一刻按类型的次序；色调：炸板跌色，其余异动涨色，告警一律告警色', () => {
    const rows = monitorRows(
      [
        cn('limit_broken', 'A.XSHG', 5 * MIN),
        cn('limit_up', 'B.XSHG', 5 * MIN),
        cn('board', 'BK0475', 5 * MIN, { name: '半导体' }),
        cn('limit_up', 'OLD.XSHG', -MIN),
      ],
      [fired('SIM1', 5 * MIN), fired('SIM9', -MIN)],
      (time) => time >= 0,
    )
    expect(rows.map((row) => [row.kind, row.tone])).toEqual([
      ['limit_up', 'up'],
      ['limit_broken', 'down'],
      ['board', 'up'],
      ['alert', 'alert'],
    ])
    expect(rows.find((row) => row.kind === 'board')).toMatchObject({ linkable: false, name: '半导体', code: '' })
    expect(rows.filter((row) => row.kind !== 'board').every((row) => row.linkable)).toBe(true)
  })

  it('不是 cn-watch 的条目、没有要点的旧条目、不认识的事件码都不画', () => {
    const other = { ...cn('limit_up', 'A.XSHG', 1), source: 'service' }
    const old = { ...cn('limit_up', 'B.XSHG', 1), facts: undefined }
    expect(monitorRows([other, old, cn('spin', 'C.XSHG', 1)], [], always)).toEqual([])
  })

  it('A 股异动规则（#3038）加的几类：跌停、快速下跌、炸板预警是跌色，翘板与跌停翘板预警是涨色；板块按涨跌幅的正负', () => {
    const rows = monitorRows(
      [
        cn('limit_down', 'A.XSHG', 9 * MIN),
        cn('limit_down_open', 'A.XSHG', 8 * MIN),
        cn('dive', 'B.XSHG', 7 * MIN, { changePercent: -6 }),
        cn('seal_up', 'C.XSHG', 6 * MIN),
        cn('seal_down', 'D.XSHG', 5 * MIN),
        cn('board', 'industry:BK1', 4 * MIN, { name: '银行', changePercent: -2.1 }),
        cn('board', 'industry:BK2', 3 * MIN, { name: '机器人', changePercent: 3.4 }),
      ],
      [],
      always,
    )
    expect(rows.map((row) => [row.kind, row.tone])).toEqual([
      ['limit_down', 'down'],
      ['limit_down_open', 'up'],
      ['dive', 'down'],
      ['seal_up', 'down'],
      ['seal_down', 'up'],
      ['board', 'down'],
      ['board', 'up'],
    ])
    expect(kindCounts(rows).map((item) => item.kind)).toEqual([
      'limit_down',
      'limit_down_open',
      'dive',
      'seal_up',
      'seal_down',
      'board',
    ])
  })

  it('告警条件的方向：上穿、高于、上涨是涨，下穿、低于、下跌是跌，穿越与通道没有', () => {
    expect(
      (
        ['above', 'greater', 'up', 'upPct', 'below', 'less', 'down', 'downPct', 'cross', 'enter', 'inside'] as const
      ).map(alertDirection),
    ).toEqual(['up', 'up', 'up', 'up', 'down', 'down', 'down', 'down', undefined, undefined, undefined])
  })
})

describe('筛选', () => {
  const rows = monitorRows(
    [cn('limit_up', 'A.XSHG', 1), cn('limit_up', 'A.XSHG', 2), cn('limit_up', 'B.XSHG', 3)],
    [fired('SIM1', 4)],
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
    const rows = monitorRows([cn('limit_up', 'A.XSHG', 1), cn('rocket', 'B.XSHG', 2)], [], always)
    expect(freshRows(null, rows).size).toBe(0)
    expect([...freshRows(new Set(['limit_up|A.XSHG']), rows)]).toEqual(['rocket|B.XSHG'])
  })
})
