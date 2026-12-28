// SPDX-License-Identifier: AGPL-3.0-only
import fixture from './cn-events.fixture.json'
import { describe, expect, it } from 'vite-plus/test'
import {
  anchorOf,
  categoryCounts,
  dayGroups,
  dayWord,
  eventsOf,
  pickKinds,
  readoutsOf,
  weekGrid,
} from './cn-events-model'

// 锚定 2026-12-08（周二）的模拟事件（market sim/cn-events.ts）：本周 12-07..12-11，下周 12-14..12-18。
const ANCHOR = '2026-12-08'
const rowsAt = async () => eventsOf(fixture.rows as never)

describe('A 股事件日历的摆法', () => {
  it('三个读数：明日事件数是下一个交易日全部类别的条数；本周解禁市值是本周交易日的解禁之和；本周新股是本周有申购日的只数', async () => {
    const events = await rowsAt()
    const all = readoutsOf(events, ANCHOR)
    expect(all.nextDay).toBe('2026-12-09')
    expect(all.next).toBe(events.filter((event) => event.tradeDate === '2026-12-09').length)
    const weekUnlock = events
      .filter((event) => event.category === 'unlock' && event.tradeDate <= '2026-12-11')
      .reduce((sum, event) => sum + (event.value ?? 0), 0)
    expect(all.weekUnlock).toBe(weekUnlock)
    expect(all.weekIpo).toBe(1)
    expect(all.next).toBe(2)
  })

  it('周视图两周各五格，按类别计数；下周三 30 条解禁', async () => {
    const events = await rowsAt()
    const grid = weekGrid(events, ANCHOR)
    expect(grid.thisWeek.map((cell) => cell.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
    ])
    expect(grid.thisWeek[1]).toMatchObject({ group: 'today', counts: { unlock: 2, earnings: 1 } })
    expect(grid.nextWeek[2].counts.unlock).toBe(30)
    expect(grid.nextWeek[2].unlockValue).toBeGreaterThan(0)
  })

  it('列表按日分组，自选的票在组里置顶并标出，其余次序不动；只看一天时只留那一天', async () => {
    const events = await rowsAt()
    // 不置顶时科创板那只（解禁市值大）在前，创业板那只在后。
    expect(dayGroups(events, ANCHOR, [], '2026-12-08')[0].events.map((event) => event.symbol)).toEqual([
      '689990.XSHG',
      '309790.XSHE',
      '689990.XSHG',
    ])
    const groups = dayGroups(events, ANCHOR, ['309790.XSHE'], '2026-12-08')
    expect(groups).toHaveLength(1)
    const day = groups[0].events
    expect(day.map((event) => [event.symbol, event.kind, event.watched])).toEqual([
      ['309790.XSHE', 'unlock', true],
      ['689990.XSHG', 'unlock', false],
      ['689990.XSHG', 'earnings', false],
    ])
    expect(dayGroups(events, ANCHOR, []).map((group) => group.date)).toEqual(
      [...new Set(events.map((event) => event.tradeDate))].sort(),
    )
  })

  it('药丸上的数不跟药丸筛；不选是全部', async () => {
    const events = await rowsAt()
    expect(pickKinds(events, [])).toHaveLength(events.length)
    expect(categoryCounts(events).unlock).toBe(events.filter((event) => event.category === 'unlock').length)
  })

  it('锚定日：没选交易日时跟着表的 asOf（北京日期）走，面板开着跨过零点、刷新回来就是新的一天；选了交易日用选的；表没到用打开的时刻', () => {
    const opened = Date.parse('2026-12-08T23:50:00+08:00')
    const refreshed = { rows: [], asOf: Date.parse('2026-12-09T00:20:00+08:00') }
    expect(anchorOf('', refreshed, opened)).toBe('2026-12-09')
    // 周日跨到周一：两周窗口换成新的一周。
    expect(
      anchorOf('', { asOf: Date.parse('2026-12-14T00:05:00+08:00') }, Date.parse('2026-12-13T23:00:00+08:00')),
    ).toBe('2026-12-14')
    expect(anchorOf('2026-12-01', refreshed, opened)).toBe('2026-12-01')
    expect(anchorOf('', undefined, opened)).toBe('2026-12-08')
    expect(anchorOf('', { unavailable: 'x' }, opened)).toBe('2026-12-08')
  })
})

describe('日子前面的词', () => {
  it.each([
    ['周四看周五', '2026-12-25', '2026-12-24', 'tomorrow'],
    ['当天', '2026-12-25', '2026-12-25', 'today'],
    ['周五看下周一', '2026-12-28', '2026-12-25', 'nextTrading'],
    ['周六看下周一', '2026-12-28', '2026-12-26', 'nextTrading'],
    ['周日看周一，就是明天', '2026-12-28', '2026-12-27', 'tomorrow'],
    ['国庆前看节后', '2026-10-08', '2026-09-30', 'nextTrading'],
    ['节里看节后', '2026-10-08', '2026-10-03', 'nextTrading'],
    ['再后面一天只写日期', '2026-12-29', '2026-12-26', null],
    ['往日只写日期', '2026-12-09', '2026-12-26', null],
  ])('%s', (_, date, today, word) => {
    expect(dayWord(date, today)).toBe(word)
  })
})
