// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { utcClock } from '@katanaview/ledger'
import type { InboxEntry } from '../../connections/agent/inbox'
import { activateLocale } from '../../i18n/i18n'
import { createInboxClient } from '../../connections/agent/inbox'
import {
  awayText,
  buildHandover,
  handoverAccounts,
  HANDOVER_BUDGET_MS,
  HANDOVER_ROWS,
  toReading,
  type HandoverInput,
  type Reading,
  type Slot,
} from './handover-model'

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
const ok = <T>(value: T): Reading<T> => ({ state: 'ok', value })
/** 三类都读到了、都是空的：这才是「没事」。 */
const nothing: HandoverInput = {
  pending: ok([]),
  inbox: ok({ unreadCount: 0, entries: [] }),
  instances: ok([]),
  accounts: [],
}

describe('交班清单（#2353）', () => {
  beforeAll(() => activateLocale('zh-CN'))

  it('三类都明确读到了空：没事，一组都不列', () => {
    expect(buildHandover(nothing)).toEqual({ groups: [], hasNews: false, allKnown: true })
    // 收件箱只有已读的：同样没事。
    const quiet = buildHandover({ ...nothing, inbox: ok({ unreadCount: 0, entries: [entry('a', { readAt: 5 })] }) })
    expect(quiet).toEqual({ groups: [], hasNews: false, allKnown: true })
  })

  // 审查 #2359：读不回来 ≠ 没事。下面两条是同一个口径的两种读不到。
  it('收件箱读失败（/inbox 回 500 时 inboxClient 给 null）：那一组写「读不到（原因）」，不算有事也不算没事（allKnown 为 false）', async () => {
    const client = createInboxClient(
      () => Promise.resolve({ url: 'http://127.0.0.1:1', token: 'x' }),
      () => Promise.resolve(new Response('boom', { status: 500 })),
    )
    const page = await client.list({ limit: 50 })
    expect(page).toBeNull()
    const slot: Slot<NonNullable<typeof page>> = page ? { status: 'ok', value: page } : { status: 'failed' }
    const inbox = toReading(slot, false)
    expect(inbox).toEqual({ state: 'failed' })
    const result = buildHandover({ ...nothing, inbox: inbox! })
    expect(result.allKnown).toBe(false)
    expect(result.hasNews).toBe(false)
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0]).toMatchObject({
      id: 'inbox',
      title: '收件箱',
      unknown: '读不到（本机服务没有答回来）',
      needsYou: false,
      rows: [],
      target: { kind: 'panel', panel: 'inbox' },
    })
  })

  it('超预算还没答回来：没超预算先等（null），超了算「读不到」写明等了多久；答回来的类照常列', () => {
    const loading: Slot<never> = { status: 'loading' }
    expect(toReading<never>(loading, false)).toBeNull()
    const late = toReading<never>(loading, true)
    expect(late).toEqual({ state: 'late' })
    const result = buildHandover({
      ...nothing,
      pending: ok([{ id: 'p', summary: '买入 a' }]),
      instances: late!,
    })
    expect(result.allKnown).toBe(false)
    expect(result.hasNews).toBe(true)
    expect(result.groups.map((group) => [group.id, group.unknown])).toEqual([
      ['pending', null],
      ['runs', `读不到（等了 ${HANDOVER_BUDGET_MS} 毫秒还没答回来）`],
    ])
    // 之后答回来了，读成 ok：回到正常的清单。
    expect(toReading({ status: 'ok', value: [] }, true)).toEqual({ state: 'ok', value: [] })
  })

  it('待确认也有读不到：台账没加载好 / 打不开，那一组写原因，不当成「没有待确认」', () => {
    const failed = buildHandover({ ...nothing, pending: { state: 'failed' } })
    expect(failed.allKnown).toBe(false)
    expect(failed.groups[0]).toMatchObject({
      id: 'pending',
      unknown: '读不到（台账没有打开）',
      target: { kind: 'pending' },
    })
  })

  it('对账差异指向账户核对，正常账户不产生待办', () => {
    const result = buildHandover({ ...nothing, checks: [{ id: 'a', text: '模拟盘', detail: '缺一笔' }] })
    expect(result.groups).toContainEqual(
      expect.objectContaining({ id: 'checks', needsYou: true, target: { kind: 'panel', panel: 'accounts' } }),
    )
    expect(buildHandover({ ...nothing, checks: [] }).hasNews).toBe(false)
  })
  it('待确认：条数加前 3 条的一句话，点它去待确认对话框', () => {
    const pending = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, summary: `买入 ${id}` }))
    const { groups, hasNews } = buildHandover({ ...nothing, pending: ok(pending) })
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
    const { groups } = buildHandover({ ...nothing, inbox: ok({ unreadCount: 7, entries }) })
    expect(groups[0]).toMatchObject({
      id: 'inbox',
      count: '7 条未读',
      more: 4,
      unknown: null,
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
      instances: ok([
        { id: 'trend-btc', state: 'running' },
        { id: 'old', state: 'stopped' },
      ]),
    })
    expect(calm.hasNews).toBe(false)
    expect(calm.groups[0].rows[0].text).toBe('1 个在运行，没有异常')

    const bad = buildHandover({
      ...nothing,
      instances: ok([
        { id: 'trend-btc', state: 'running' },
        { id: 'grid-eth', state: 'error' },
        { id: 'mm-sol', state: 'risk_paused' },
      ]),
    })
    expect(bad.hasNews).toBe(true)
    expect(bad.groups[0]).toMatchObject({ id: 'runs', needsYou: true, target: { kind: 'panel', panel: 'runCenter' } })
    expect(bad.groups[0].rows.map((row) => [row.text, row.detail])).toEqual([
      ['1 个在运行，2 个异常停止', null],
      ['grid-eth', '报错停了'],
      ['mm-sol', '回撤到线，已暂停'],
    ])
  })

  it('有仓位等认领：算要处理，摘要不写没有异常', () => {
    const { groups, hasNews } = buildHandover({
      ...nothing,
      instances: ok([{ id: 'trend-btc', state: 'running', unclaimed: 2 }]),
    })
    expect(hasNews).toBe(true)
    expect(groups[0].rows.map((row) => [row.text, row.detail])).toEqual([
      ['1 个在运行，1 个有仓位等你认领', null],
      ['trend-btc', '有仓位等你认领'],
    ])
  })

  it('账户：只是陪衬，单独有账户不算有事；有事时跟着列出，当日盈亏带正负号', () => {
    const account = { id: 'a1', name: '练习', currency: 'USDT', equity: '10123.45', dayPnl: '123.45' }
    expect(buildHandover({ ...nothing, accounts: [account] }).hasNews).toBe(false)
    const { groups, hasNews } = buildHandover({
      ...nothing,
      pending: ok([{ id: 'p', summary: 's' }]),
      accounts: [account],
    })
    expect(hasNews).toBe(true)
    expect(groups.map((group) => group.id)).toEqual(['pending', 'account'])
    expect(groups[1].rows[0].text).toBe('练习 · 净值 10,123.45 USDT · 当日 +123.45')
    const noStart = buildHandover({ ...nothing, accounts: [{ ...account, dayPnl: null }] })
    expect(noStart.groups[0].rows[0].text).toBe('练习 · 净值 10,123.45 USDT')
    const loss = buildHandover({ ...nothing, accounts: [{ ...account, equity: '9900', dayPnl: '-100' }] })
    expect(loss.groups[0].rows[0].text).toBe('练习 · 净值 9,900.00 USDT · 当日 −100.00')
  })

  it('四类都有：顺序是待确认、收件箱、策略运行、账户', () => {
    const { groups } = buildHandover({
      pending: ok([{ id: 'p', summary: 's' }]),
      inbox: ok({ unreadCount: 1, entries: [entry('u')] }),
      instances: ok([{ id: 'x', state: 'error' }]),
      accounts: [{ id: 'a', name: 'A', currency: 'USD', equity: '1', dayPnl: null }],
    })
    expect(groups.map((group) => group.id)).toEqual(['pending', 'inbox', 'runs', 'account'])
  })
})

describe('账户快照 → 交班里的账户行（走统一 computeDailyPnl）', () => {
  const HOUR = 3_600_000
  const DAY = Date.UTC(2026, 9, 1)
  const NOW = DAY + 12 * HOUR
  const accounts = [
    { id: 'a1', name: '练习', currency: 'USDT' },
    { id: 'a2', name: '实盘', currency: 'USD' },
  ]
  const snap = (
    accountId: string,
    time: number,
    equity: string,
    reason: 'timer' | 'day_roll' = 'timer',
    currency = 'USDT',
  ) => ({
    accountId,
    time,
    equity,
    currency,
    reason,
    deletedAt: null,
  })

  it('没有快照就没有这一行（不画假数）', () => {
    expect(handoverAccounts(accounts, [], NOW, [], utcClock)).toEqual([])
  })

  it('净值取最新一条；当日盈亏按今日 0 点快照扣除净转入；最新的比 36 小时还旧整行不给', () => {
    const rows = handoverAccounts(
      accounts,
      [
        snap('a1', DAY - 24 * HOUR, '900', 'day_roll'),
        snap('a1', DAY, '1000', 'day_roll'),
        snap('a1', NOW - HOUR, '2100'),
        snap('a2', NOW - 40 * HOUR, '5', 'timer', 'USD'),
      ],
      NOW,
      [
        {
          accountId: 'a1',
          time: DAY + 2 * HOUR,
          kind: 'deposit',
          currency: 'USDT',
          amount: '1000',
          deletedAt: null,
        },
      ],
      utcClock,
    )
    expect(rows).toEqual([
      {
        id: 'a1',
        name: '练习',
        currency: 'USDT',
        equity: '2100',
        dayPnl: '100',
        dayBaselineTime: DAY,
        dayBaselineFromMidnight: true,
      },
    ])
  })

  it('起点不在今日、币种对不上、最新这条自己就是今日唯一快照：只给净值', () => {
    const old = handoverAccounts(
      accounts,
      [snap('a1', DAY - 24 * HOUR, '1', 'day_roll'), snap('a1', NOW - HOUR, '2')],
      NOW,
      [],
      utcClock,
    )
    expect(old[0].dayPnl).toBeNull()
    const other = handoverAccounts(
      accounts,
      [snap('a1', DAY, '1', 'day_roll', 'USD'), snap('a1', NOW - HOUR, '2', 'timer', 'USDT')],
      NOW,
      [],
      utcClock,
    )
    expect(other[0].dayPnl).toBeNull()
    const self = handoverAccounts(accounts, [snap('a1', DAY, '1', 'day_roll')], NOW, [], utcClock)
    expect(self[0].dayPnl).toBeNull()
  })

  it('最新快照之后发生的转入不扣减当日盈亏', () => {
    const rows = handoverAccounts(
      accounts,
      [snap('a1', DAY, '1000', 'day_roll'), snap('a1', NOW - HOUR, '1000')],
      NOW,
      [
        {
          accountId: 'a1',
          time: NOW - 30 * 60_000,
          kind: 'deposit',
          currency: 'USDT',
          amount: '500',
          deletedAt: null,
        },
      ],
      utcClock,
    )
    expect(rows[0].dayPnl).toBe('0')
  })

  it('账户按最新快照排，新的在前', () => {
    const rows = handoverAccounts(
      accounts,
      [snap('a1', NOW - 5 * HOUR, '1'), snap('a2', NOW - HOUR, '2', 'timer', 'USD')],
      NOW,
      [],
      utcClock,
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
