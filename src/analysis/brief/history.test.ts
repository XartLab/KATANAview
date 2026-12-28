// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BriefEntry, CheckEntry, EntryState } from './book'
import { briefHistory, nextDayHistory, shownOf } from './history'

// 稿件格的历史（#3014）：一个模块按交易日一天一行、交易日倒序；一天看哪一份（草稿 > 已接受 > 最后收的）、几版、关注方向。

let serial = 0
const entry = (
  tradeDate: string,
  state: EntryState,
  extra: Partial<BriefEntry> = {},
  module: BriefEntry['module'] = 'recap',
): BriefEntry => ({
  id: `b${serial++}`,
  module,
  tradeDate,
  origin: `o${serial}`,
  agent: '模拟 Agent',
  receivedAt: serial,
  state,
  acceptedAt: null,
  closedAt: null,
  reason: null,
  version: null,
  sections: [],
  hidden: [],
  cites: {},
  ...extra,
})
const check = (writtenOn: string, state: CheckEntry['state']): CheckEntry => ({
  id: `c${serial++}`,
  entry: null,
  source: 'manual',
  agent: '',
  writtenOn,
  target: '2099-01-01',
  receivedAt: serial,
  order: serial,
  state,
  acceptedAt: null,
  rejectedAt: null,
  edited: false,
  check: {} as CheckEntry['check'],
  cites: {},
  result: null,
})

describe('稿件格的历史（#3014）', () => {
  it('按交易日一天一行，交易日倒序；只列这个模块的', () => {
    const entries = [
      entry('2026-11-10', 'accepted', { version: 1 }),
      entry('2026-11-12', 'draft'),
      entry('2026-11-11', 'rejected'),
      entry('2026-11-13', 'draft', {}, 'morning'),
    ]
    expect(briefHistory(entries, 'recap').map((day) => day.date)).toEqual(['2026-11-12', '2026-11-11', '2026-11-10'])
    expect(briefHistory(entries, 'morning').map((day) => day.date)).toEqual(['2026-11-13'])
    expect(briefHistory([], 'recap')).toEqual([])
  })

  it('同一天几份合成一行：草稿优先，其次已接受；版数是接受过的最大版号；方向跟显示的那份', () => {
    const entries = [
      entry('2026-11-12', 'superseded', { version: 1, focus: '半导体能否持续' }),
      entry('2026-11-12', 'accepted', { version: 2, focus: '量能是否放大' }),
      entry('2026-11-12', 'draft', { focus: '高位股退潮' }),
    ]
    expect(briefHistory(entries, 'recap')).toEqual([
      { date: '2026-11-12', state: 'draft', count: 2, focus: '高位股退潮' },
    ])
    // 草稿处理掉（退回）以后：看已接受的第 2 版。
    const later = [entries[0], entries[1], { ...entries[2], state: 'rejected' as const }]
    expect(briefHistory(later, 'recap')[0]).toEqual({
      date: '2026-11-12',
      state: 'accepted',
      count: 2,
      focus: '量能是否放大',
    })
  })

  it('只有退回的：状态已退回、0 版；显示的那份没方向时用这一天最后一份带方向的', () => {
    const entries = [entry('2026-11-12', 'rejected', { focus: '先前的方向' }), entry('2026-11-12', 'rejected')]
    expect(briefHistory(entries, 'recap')).toEqual([
      { date: '2026-11-12', state: 'rejected', count: 0, focus: '先前的方向' },
    ])
    expect(shownOf(entries)?.id).toBe(entries[1].id)
  })

  it('明日验证按写条件的那天列：有草稿算草稿、有接受算已接受、全退回算已退回；条数不算退回的；方向取那天的稿', () => {
    const entries = [entry('2026-11-12', 'draft', { focus: '半导体能否持续' }, 'nextDay')]
    const checks = [
      check('2026-11-12', 'draft'),
      check('2026-11-12', 'accepted'),
      check('2026-11-11', 'accepted'),
      check('2026-11-10', 'rejected'),
    ]
    expect(nextDayHistory(entries, checks)).toEqual([
      { date: '2026-11-12', state: 'draft', count: 2, focus: '半导体能否持续' },
      { date: '2026-11-11', state: 'accepted', count: 1, focus: null },
      { date: '2026-11-10', state: 'rejected', count: 0, focus: null },
    ])
  })

  it('明日验证：Agent 交了稿、条件一条都没收的那天也列，状态照那份稿、0 条', () => {
    const entries = [entry('2026-11-13', 'draft', { focus: '量能是否放大' }, 'nextDay')]
    expect(nextDayHistory(entries, [])).toEqual([
      { date: '2026-11-13', state: 'draft', count: 0, focus: '量能是否放大' },
    ])
  })
})
