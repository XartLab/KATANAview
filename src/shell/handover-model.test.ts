// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { InboxEntry } from '../connections/inbox'
import { activateLocale } from '../i18n/i18n'
import { awayText, buildHandover, handoverAccounts, HANDOVER_ROWS, type HandoverInput } from './handover-model'

const entry = (id: string, over: Partial<InboxEntry> = {}): InboxEntry => ({
  id,
  ts: 1,
  source: 'alerts',
  title: `告警 ${id}`,
  body: '',
  files: [],
  readAt: null,
  origin: { kind: 'manual' },
  ...over,
})
const nothing: HandoverInput = { pending: [], inbox: null, instances: null, accounts: [] }

describe('交班清单（#2353）', () => {
  beforeAll(() => activateLocale('zh-CN'))

  it('什么数据都没有：没事，一组都不列', () => {
    expect(buildHandover(nothing)).toEqual({ groups: [], hasNews: false })
    // 读到了但是空的：同样没事。
    const quiet = buildHandover({
      ...nothing,
      inbox: { unreadCount: 0, entries: [entry('a', { readAt: 5 })] },
      instances: [],
    })
    expect(quiet).toEqual({ groups: [], hasNews: false })
  })

  it('待确认：条数加前 3 条的一句话，点它去待确认对话框', () => {
    const pending = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, summary: `买入 ${id}` }))
    const { groups, hasNews } = buildHandover({ ...nothing, pending })
    expect(hasNews).toBe(true)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      id: 'pending',
      title: '待确认',
      count: '5 条',
      more: 2,
      target: { kind: 'pending' },
    })
    expect(groups[0].rows.map((row) => row.text)).toEqual(['买入 a', '买入 b', '买入 c'])
    expect(groups[0].rows).toHaveLength(HANDOVER_ROWS)
  })

  it('收件箱：只列未读，前 3 条带来源，总数用服务给的未读数；点它去收件箱', () => {
    const entries = [
      entry('r', { readAt: 9 }),
      entry('u1'),
      entry('u2', { title: undefined, source: 'tasks' }),
      entry('u3'),
    ]
    const { groups } = buildHandover({ ...nothing, inbox: { unreadCount: 7, entries } })
    expect(groups[0]).toMatchObject({
      id: 'inbox',
      count: '7 条未读',
      more: 4,
      target: { kind: 'panel', panel: 'inbox' },
    })
    expect(groups[0].rows).toEqual([
      { id: 'u1', text: '告警 u1', detail: '价格告警' },
      { id: 'u2', text: '无人值守任务', detail: null },
      { id: 'u3', text: '告警 u3', detail: '价格告警' },
    ])
  })

  it('策略运行：异常停止的列名字且算有事；全都正常只是一行陪衬，不算有事', () => {
    const calm = buildHandover({
      ...nothing,
      instances: [
        { id: 'trend-btc', state: 'running' },
        { id: 'old', state: 'stopped' },
      ],
    })
    expect(calm.hasNews).toBe(false)
    expect(calm.groups[0].rows[0].text).toBe('1 个在运行，没有异常')

    const bad = buildHandover({
      ...nothing,
      instances: [
        { id: 'trend-btc', state: 'running' },
        { id: 'grid-eth', state: 'error' },
        { id: 'mm-sol', state: 'risk_paused' },
      ],
    })
    expect(bad.hasNews).toBe(true)
    expect(bad.groups[0]).toMatchObject({ id: 'runs', needsYou: true, target: { kind: 'panel', panel: 'runCenter' } })
    expect(bad.groups[0].rows.map((row) => [row.text, row.detail])).toEqual([
      ['1 个在运行，2 个异常停止', null],
      ['grid-eth', '报错停了'],
      ['mm-sol', '回撤到线，已暂停'],
    ])
  })

  it('账户：只是陪衬，单独有账户不算有事；有事时跟着列出，当日盈亏带正负号', () => {
    const account = { id: 'a1', name: '练习', currency: 'USDT', equity: '10123.45', dayStart: '10000' }
    expect(buildHandover({ ...nothing, accounts: [account] }).hasNews).toBe(false)
    const { groups, hasNews } = buildHandover({ ...nothing, pending: [{ id: 'p', summary: 's' }], accounts: [account] })
    expect(hasNews).toBe(true)
    expect(groups.map((group) => group.id)).toEqual(['pending', 'account'])
    expect(groups[1].rows[0].text).toBe('练习 · 净值 10,123.45 USDT · 当日 +123.45')
    const noStart = buildHandover({ ...nothing, accounts: [{ ...account, dayStart: null }] })
    expect(noStart.groups[0].rows[0].text).toBe('练习 · 净值 10,123.45 USDT')
    const loss = buildHandover({ ...nothing, accounts: [{ ...account, equity: '9900' }] })
    expect(loss.groups[0].rows[0].text).toBe('练习 · 净值 9,900.00 USDT · 当日 −100.00')
  })

  it('四类都有：顺序是待确认、收件箱、策略运行、账户', () => {
    const { groups } = buildHandover({
      pending: [{ id: 'p', summary: 's' }],
      inbox: { unreadCount: 1, entries: [entry('u')] },
      instances: [{ id: 'x', state: 'error' }],
      accounts: [{ id: 'a', name: 'A', currency: 'USD', equity: '1', dayStart: null }],
    })
    expect(groups.map((group) => group.id)).toEqual(['pending', 'inbox', 'runs', 'account'])
  })
})

describe('账户快照 → 交班里的账户行', () => {
  const HOUR = 3_600_000
  const NOW = 100 * HOUR
  const accounts = [
    { id: 'a1', name: '练习', currency: 'USDT' },
    { id: 'a2', name: '实盘', currency: 'USD' },
  ]
  const snap = (accountId: string, time: number, equity: string, reason = 'timer', currency = 'USDT') => ({
    accountId,
    time,
    equity,
    currency,
    reason,
  })

  it('没有快照就没有这一行（不画假数）', () => {
    expect(handoverAccounts(accounts, [], NOW)).toEqual([])
  })

  it('净值取最新一条；当日起点取最近一条日切；最新的比 36 小时还旧整行不给', () => {
    const rows = handoverAccounts(
      accounts,
      [
        snap('a1', NOW - 30 * HOUR, '900', 'day_roll'),
        snap('a1', NOW - 10 * HOUR, '1000', 'day_roll'),
        snap('a1', NOW - 1 * HOUR, '1100'),
        snap('a2', NOW - 40 * HOUR, '5', 'timer', 'USD'),
      ],
      NOW,
    )
    expect(rows).toEqual([{ id: 'a1', name: '练习', currency: 'USDT', equity: '1100', dayStart: '1000' }])
  })

  it('起点太老（超过 36 小时）、币种对不上、最新这条自己就是日切：只给净值', () => {
    const old = handoverAccounts(
      accounts,
      [snap('a1', NOW - 50 * HOUR, '1', 'day_roll'), snap('a1', NOW - HOUR, '2')],
      NOW,
    )
    expect(old[0].dayStart).toBeNull()
    const other = handoverAccounts(
      accounts,
      [snap('a1', NOW - 5 * HOUR, '1', 'day_roll', 'USD'), snap('a1', NOW - HOUR, '2')],
      NOW,
    )
    expect(other[0].dayStart).toBeNull()
    const self = handoverAccounts(accounts, [snap('a1', NOW - 5 * HOUR, '1', 'day_roll')], NOW)
    expect(self[0].dayStart).toBeNull()
  })

  it('账户按最新快照排，新的在前', () => {
    const rows = handoverAccounts(
      accounts,
      [snap('a1', NOW - 5 * HOUR, '1'), snap('a2', NOW - HOUR, '2', 'timer', 'USD')],
      NOW,
    )
    expect(rows.map((row) => row.id)).toEqual(['a2', 'a1'])
  })
})

describe('离开多久', () => {
  beforeAll(() => activateLocale('zh-CN'))
  const MIN = 60_000
  const NOW = 1_000_000_000

  it('没有记录、不满 1 分钟、时钟倒退：不写时长', () => {
    expect(awayText(null, NOW)).toBeNull()
    expect(awayText(NOW - 30_000, NOW)).toBeNull()
    expect(awayText(NOW + MIN, NOW)).toBeNull()
  })

  it('分钟、小时、天', () => {
    expect(awayText(NOW - 5 * MIN, NOW)).toBe('离开 5 分钟')
    expect(awayText(NOW - 7 * 60 * MIN - 20 * MIN, NOW)).toBe('离开 7 小时')
    expect(awayText(NOW - 47 * 60 * MIN, NOW)).toBe('离开 47 小时')
    expect(awayText(NOW - 72 * 60 * MIN, NOW)).toBe('离开 3 天')
  })
})
