// SPDX-License-Identifier: AGPL-3.0-only
import { lotReminderPlan } from '@katanaview/alerts'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createInboxStore } from '../inbox/store.ts'
import type { SourceScope } from '../sources.ts'
import { createMonitorService, type MonitorService } from './service.ts'

// 持仓提醒（#3067）在服务这一层：批次的提醒整组写进告警簿，页面关着照样判；止损碰到就报，到期按时刻报，批次卖完停下后不再报。
// 时间用手动钟，1 秒一拍由测试推进。

const SYMBOL = '600519.XSHG'
const info: SourceInfo = {
  id: 'sim',
  venues: ['XSHG'],
  name: 'sim',
  scope: 'test',
  note: '',
  firstTime: 0,
  state: 'ready',
  capabilities: { bars: { ok: true }, quotes: { ok: true }, trades: { ok: true } },
}
// 2026-09-28（周一）北京时间 10:00 买入。
const START = Date.parse('2026-09-28T02:00:00Z')

function rig() {
  let now = START
  const ticks: (() => void)[] = []
  type Trade = { time: number; price: number; size: number; side: string }
  let trades: ((batch: Trade[]) => void) | null = null
  const source = {
    feed: {
      subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
        trades = onTrades
        return () => (trades = null)
      },
    },
  } as unknown as ServedSource
  const scope = {
    clock: {
      now: () => now,
      every: (_ms: number, tick: () => void) => {
        ticks.push(tick)
        return () => {}
      },
    },
    sources: { list: () => [info], subscribe: () => () => {} },
    resolve: () => source,
  } as unknown as SourceScope
  const service = createMonitorService({ scope, inbox: createInboxStore(), vault: createMemoryVault() })
  services.push(service)
  return {
    service,
    advanceTo: (time: number) => {
      now = time
      for (const tick of ticks) tick()
    },
    trade: (price: number) => trades?.([{ time: now, price, size: 100, side: 'sell' }]),
  }
}

const services: MonitorService[] = []
afterEach(() => {
  for (const service of services.splice(0)) service.close()
})

const plan = lotReminderPlan({
  lot: { account: 'acc', trade: 'buy-1', symbol: SYMBOL, cost: '10', buyDay: '2026-09-28' },
  tick: 0.01,
  targetPct: 10,
  stopPct: 5,
  due: { holdDays: 2 },
  leadDays: 1,
  tradingDays: ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-08'],
})
const drafts = plan.ok ? plan.drafts : []

describe('持仓提醒在服务里判', () => {
  it('止损碰到就报（含等于），记录里是哪条批次提醒', () => {
    const { service, trade, advanceTo } = rig()
    expect(service.act({ type: 'setLot', account: 'acc', trade: 'buy-1', symbol: SYMBOL, drafts })).toEqual({
      ok: true,
    })
    advanceTo(START + 1000)
    trade(9.6)
    expect(service.alertsView().log).toEqual([])
    trade(9.5)
    const view = service.alertsView()
    const stop = view.alerts.find((alert) => alert.lot?.role === 'stop')!
    expect(stop.status).toBe('triggered')
    expect(view.log.map((item) => [item.alert, item.condition, item.last])).toEqual([[stop.id, 'atMost', 9.5]])
    // 推送的那一句写明是哪个批次的哪一条。
    const event = service.view().events.find((item) => item.code === 'alert.price')
    expect(event?.detail).toContain('[持仓提醒·止损，2026-09-28 买入的批次，成本 10]')
  })

  it('还没收到价就写没在判（noprice），收到了才算在判', () => {
    const { service, trade, advanceTo } = rig()
    service.act({ type: 'setLot', account: 'acc', trade: 'buy-1', symbol: SYMBOL, drafts })
    advanceTo(START + 1000)
    const before = service.alertsView()
    expect(before.unjudged).toHaveLength(3)
    expect(Object.values(before.faults).map((fault) => fault.code)).toEqual(['noprice', 'noprice', 'noprice'])
    trade(10)
    expect(service.alertsView().unjudged).toEqual([])
    expect(service.alertsView().faults).toEqual({})
  })

  it('到期提醒到了提醒那天 9:15 才报，带最近一笔的价', () => {
    const { service, trade, advanceTo } = rig()
    service.act({ type: 'setLot', account: 'acc', trade: 'buy-1', symbol: SYMBOL, drafts })
    trade(10.2)
    const remindAt = Date.parse('2026-09-29T01:15:00Z')
    advanceTo(remindAt - 1000)
    expect(service.alertsView().log).toEqual([])
    advanceTo(remindAt)
    const [hit] = service.alertsView().log
    expect(hit).toMatchObject({ condition: 'date', at: remindAt, last: 10.2 })
    advanceTo(remindAt + 60_000)
    expect(service.alertsView().log).toHaveLength(1)
  })

  it('批次卖完：提醒停下写明原因，之后碰到止损也不报', () => {
    const { service, trade, advanceTo } = rig()
    service.act({ type: 'setLot', account: 'acc', trade: 'buy-1', symbol: SYMBOL, drafts })
    expect(
      service.act({ type: 'endLots', lots: [{ account: 'acc', trade: 'buy-1', reason: 'soldOut' }] }),
    ).toMatchObject({ ok: true })
    const { alerts } = service.alertsView()
    expect(alerts.map((alert) => [alert.status, alert.lot?.ended])).toEqual([
      ['stopped', 'soldOut'],
      ['stopped', 'soldOut'],
      ['stopped', 'soldOut'],
    ])
    advanceTo(START + 1000)
    trade(9)
    advanceTo(Date.parse('2026-09-30T02:00:00Z'))
    expect(service.alertsView().log).toEqual([])
  })
})
