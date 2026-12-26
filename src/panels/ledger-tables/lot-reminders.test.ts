// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, decodeAlerts, lotReminderPlan, type PriceAlert } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import {
  lotAvailability,
  lotForm,
  lotLines,
  planLot,
  rangeOf,
  settingOf,
  tradingDaysFrom,
  tradingDaysLeft,
} from './lot-reminders'

// 持仓提醒对话框的显示逻辑（#3067）：交易日历按 A 股的休市安排（2026 国庆 10-01 至 10-07 休市，rules-cn.ts），批次与它的提醒对上。

const NOW = Date.parse('2026-09-28T02:00:00Z')

function bookWith(trade: string, account = 'acc'): PriceAlert[] {
  const plan = lotReminderPlan({
    lot: { account, trade, symbol: '600519.XSHG', cost: '10', buyDay: '2026-09-28' },
    tick: 0.01,
    targetPct: 10,
    stopPct: 5,
    due: { holdDays: 3 },
    leadDays: 1,
    tradingDays: tradingDaysFrom('2026-09-28', 'cn'),
  })
  if (!plan.ok) throw new Error('plan')
  return applyAlertAction(
    decodeAlerts(null),
    { type: 'setLot', account, trade, symbol: '600519.XSHG', drafts: plan.drafts },
    NOW,
    () => `${trade}-${Math.random()}`,
  ).book.alerts
}

describe('交易日', () => {
  it('跳过周末与国庆休市', () => {
    expect(tradingDaysFrom('2026-09-28', 'cn', 12)).toEqual([
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
      '2026-10-08',
      '2026-10-09',
    ])
  })
  it('到期还剩几个交易日：休市日不算，当天是 0，过了是负数', () => {
    expect(tradingDaysLeft('2026-09-29', '2026-10-08', 'cn')).toBe(2)
    expect(tradingDaysLeft('2026-10-08', '2026-10-08', 'cn')).toBe(0)
    expect(tradingDaysLeft('2026-10-09', '2026-10-08', 'cn')).toBe(-1)
  })
})

describe('仓位里的批次', () => {
  const position = {
    accountId: 'acc',
    lots: [
      { id: 'b1', direction: 'long' as const, qty: '200', price: '10', time: NOW },
      { id: 'b2', direction: 'long' as const, qty: '100', price: '10.5', time: NOW + 86_400_000 },
    ],
  }
  it('一行一个批次，带上它自己的提醒和上次的参数', () => {
    const alerts = bookWith('b1')
    const lines = lotLines(position, alerts, () => '2026-09-28')
    expect(lines.map((line) => [line.trade, line.qty, line.cost, line.reminders.length])).toEqual([
      ['b1', '200', '10', 3],
      ['b2', '100', '10.5', 0],
    ])
    expect(lotForm(lines[0]!.setting)).toMatchObject({ targetPct: 10, stopPct: 5, dueMode: 'hold', holdDays: 3 })
    expect(settingOf(lotForm(lines[0]!.setting))).toEqual(lines[0]!.setting)
    // 没设过用 TSP 新建批次的默认值：止盈止损不设，提前 1 天。
    expect(lotForm(null)).toMatchObject({ targetPct: 0, stopPct: 0, dueMode: 'none', leadDays: 1 })
  })
  it('批次卖完标过的提醒不算这个批次的', () => {
    const alerts = bookWith('b1').map((alert) => ({ ...alert, lot: { ...alert.lot!, ended: 'soldOut' as const } }))
    expect(lotLines(position, alerts, () => '2026-09-28')[0]!.reminders).toEqual([])
  })
})

describe('双向刻度', () => {
  it('左端止损、右端止盈，成本与现价换成位置；现价出了一端钉在端上', () => {
    expect(rangeOf(10, 10.5, 9.5, 11)).toEqual({ cost: 1 / 3, last: 2 / 3, over: null })
    expect(rangeOf(10, 9.4, 9.5, 11)).toMatchObject({ last: 0, over: 'low' })
    // 只设了止损：止盈那端按成本对称补上
    expect(rangeOf(10, 10, 9.5, null)).toEqual({ cost: 0.5, last: 0.5, over: null })
    expect(rangeOf(10, 10, null, null)).toBeNull()
  })
})

describe('仓位簿的铃', () => {
  const leg = { accountId: 'acc', instrument: '600519.XSHG', qty: '300' }
  it('A 股多头才有；数生效的批次提醒；均价记账的账户是灰的', () => {
    expect(lotAvailability(leg, { costMethod: 'fifo' }, bookWith('b1'))).toEqual({ ok: true, count: 3 })
    expect(lotAvailability({ ...leg, instrument: 'BTCUSDT.BINANCE' }, { costMethod: 'fifo' }, [])).toBeNull()
    expect(lotAvailability({ ...leg, qty: '-100' }, { costMethod: 'fifo' }, [])).toBeNull()
    expect(lotAvailability(leg, { costMethod: 'average' }, [])?.ok).toBe(false)
    expect(lotAvailability(leg, { costMethod: 'fifo' }, bookWith('b1', 'other'))?.count).toBe(0)
  })
})

describe('每个批次按自己的买入日算日历（#3078）', () => {
  const setting = (due: { holdDays: number } | { date: string }) => ({ targetPct: 0, stopPct: 5, due, leadDays: 1 })
  const plan = (buyDay: string, due: { holdDays: number } | { date: string }) =>
    planLot({
      account: 'acc',
      symbol: '600519.XSHG',
      line: { trade: 't', cost: '10', buyDay },
      tick: 0.01,
      setting: setting(due),
      calendar: 'cn',
    })
  it('两年前买的批次也能设到今年年底的到期日', () => {
    const old = plan('2025-01-02', { date: '2026-12-30' })
    expect(old.ok && old.due?.day).toBe('2026-12-30')
  })
  it('新批次持有 20 个交易日不受旧批次影响', () => {
    const fresh = plan('2026-12-24', { holdDays: 20 })
    expect(fresh.ok && fresh.due?.day).toBeTruthy()
  })
  it('持有 250 个交易日（对话框的上限）也算得出', () => {
    expect(plan('2026-09-28', { holdDays: 250 }).ok).toBe(true)
  })
})
