// SPDX-License-Identifier: AGPL-3.0-only
import { lotReminderPlan } from '@katanaview/alerts'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { startFakeAshare } from '../dev/fake-ashare.ts'
import { isBackground } from '../priority.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { ashareAdapter } from '../exchanges/ashare/index.ts'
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

function rig(
  extra: {
    factors?: () => Promise<{ time: number; factor: number }[]>
    quotes?: boolean
    source?: (clock: never) => ServedSource
    start?: number
  } = {},
) {
  let now = extra.start ?? START
  const ticks: (() => void)[] = []
  type Trade = { time: number; price: number; size: number; side: string }
  let trades: ((batch: Trade[]) => void) | null = null
  type Quote = { last: number; quoteTime?: number; limitDown?: number; halted?: boolean }
  let quotes: ((batch: Map<string, Quote>) => void) | null = null
  const source = {
    ...(extra.factors ? { factors: extra.factors } : {}),
    ...(extra.quotes
      ? {
          subscribeQuotes: (_refs: unknown, onQuotes: (batch: Map<string, Quote>) => void) => {
            quotes = onQuotes
            return () => (quotes = null)
          },
        }
      : {}),
    feed: extra.quotes
      ? undefined
      : {
          subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
            trades = onTrades
            return () => (trades = null)
          },
        },
  } as unknown as ServedSource
  let opened: ServedSource | undefined
  const scope = {
    clock: {
      now: () => now,
      every: (_ms: number, tick: () => void) => {
        ticks.push(tick)
        return () => {}
      },
    },
    sources: { list: () => [info], subscribe: () => () => {} },
    resolve: () => (opened ??= extra.source?.(scope.clock as never) ?? source),
  } as unknown as SourceScope
  const service = createMonitorService({ scope, inbox: createInboxStore(), vault: createMemoryVault() })
  services.push(service)
  return {
    service,
    advanceTo: (time: number) => {
      now = time
      for (const tick of ticks) tick()
    },
    quote: (last: number, more: Partial<Quote> = {}) =>
      quotes?.(new Map([[SYMBOL, { last, quoteTime: now, ...more }]])),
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

describe('行情停了、卖不出、除权除息', () => {
  const at = (text: string) => Date.parse(`${text}+08:00`)
  const set = (service: MonitorService) =>
    service.act({ type: 'setLot', account: 'acc', trade: 'buy-1', symbol: SYMBOL, drafts })
  const stopOf = (service: MonitorService) => service.alertsView().alerts.find((alert) => alert.lot?.role === 'stop')!
  const details = (service: MonitorService) =>
    service
      .view()
      .events.filter((item) => item.code === 'alert.price')
      .map((item) => item.detail)

  const notices = (service: MonitorService) =>
    service
      .alertsView()
      .log.map((item) => item.notice)
      .filter(Boolean)

  it('开市时间里行情不再来：写 stalled，一次停顿只通知一次；午休、停牌不算', () => {
    const { service, quote, advanceTo } = rig({ quotes: true })
    set(service)
    quote(10)
    advanceTo(START + 60_000)
    expect(service.alertsView().unjudged).toEqual([])
    advanceTo(START + 120_000)
    expect(service.alertsView().faults[stopOf(service).id]).toEqual({ code: 'stalled', since: START })
    expect(service.alertsView().unjudged).toContain(stopOf(service).id)
    advanceTo(START + 180_000)
    expect(notices(service)).toEqual(['stalled'])
    expect(details(service).at(-1)).toContain('没在盯')
    advanceTo(at('2026-09-28T12:00:00'))
    expect(service.alertsView().faults).toEqual({})
    advanceTo(at('2026-09-28T13:00:30'))
    expect(service.alertsView().faults).toEqual({})
    advanceTo(at('2026-09-28T13:05:00'))
    expect(notices(service)).toEqual(['stalled'])
    quote(10)
    advanceTo(at('2026-09-28T13:08:00'))
    advanceTo(at('2026-09-28T13:08:30'))
    expect(notices(service)).toEqual(['stalled', 'stalled'])
    quote(10, { halted: true })
    advanceTo(at('2026-09-28T13:15:00'))
    expect(service.alertsView().faults).toEqual({})
  })

  it('时钟一下跳过去、行情随后就到（机器睡醒）：不通知', () => {
    const { service, quote, advanceTo } = rig({ quotes: true })
    set(service)
    quote(10)
    advanceTo(START + 600_000)
    quote(10)
    advanceTo(START + 601_000)
    expect(notices(service)).toEqual([])
  })

  it('行情照常到、只是时刻不走：写最后成交，照常在判，不通知', () => {
    const { service, quote, advanceTo } = rig({ quotes: true })
    set(service)
    for (let time = START; time <= START + 180_000; time += 5000) {
      advanceTo(time)
      quote(10, { quoteTime: START })
    }
    const view = service.alertsView()
    expect(view.faults[stopOf(service).id]).toEqual({ code: 'lasttrade', since: START })
    expect(view.unjudged).toEqual([])
    expect(view.log).toEqual([])
  })

  it('复权因子取不回来：照常判，超时后行上写没查成，当天再取', async () => {
    let calls = 0
    const { service, trade, advanceTo } = rig({
      // 数据源自己的超时（从发出那一刻算）报出来的就是一次失败。
      factors: () => {
        calls += 1
        return Promise.reject(new Error('请求超时'))
      },
    })
    set(service)
    advanceTo(START + 1000)
    trade(10)
    expect(service.alertsView().faults).toEqual({})
    await new Promise((resolve) => setTimeout(resolve, 0))
    advanceTo(START + 20_000)
    trade(10)
    expect(service.alertsView().faults[stopOf(service).id]?.code).toBe('noexright')
    expect(service.alertsView().unjudged).toEqual([])
    advanceTo(START + 6 * 60_000)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toBe(2)
    trade(9.5)
    expect(stopOf(service).status).toBe('triggered')
  })

  it('一直没收到过行情：连续竞价里过了时间也通知一次', () => {
    const { service, advanceTo } = rig({ quotes: true })
    set(service)
    advanceTo(START + 1000)
    advanceTo(START + 120_000)
    advanceTo(START + 140_000)
    advanceTo(START + 300_000)
    expect(notices(service)).toEqual(['stalled'])
  })

  it('复权查询一个一个排着：后面的在等前面的，不算查不成；发出去的是后台请求', async () => {
    const asked: [string, boolean][] = []
    const { service, advanceTo } = rig({
      factors: ((symbol: string) => {
        asked.push([symbol, isBackground()])
        return new Promise(() => {})
      }) as never,
    })
    set(service)
    const other = '600000.XSHG'
    service.act({
      type: 'setLot',
      account: 'acc',
      trade: 'buy-2',
      symbol: other,
      drafts: drafts.map((draft) => ({ ...draft, symbol: other, lot: { ...draft.lot!, trade: 'buy-2' } })),
    })
    advanceTo(START + 1000)
    advanceTo(START + 120_000)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked).toEqual([[SYMBOL, true]])
    expect(Object.values(service.alertsView().faults).map((fault) => fault.code)).not.toContain('noexright')
  })

  it('除权停下的通知：别的批次改了、卖完了都不清，重设或删掉本批次才清', async () => {
    const { service, advanceTo } = rig({
      factors: async () => [{ time: Date.parse('2026-09-29T00:00:00Z'), factor: 2 }],
    })
    set(service)
    advanceTo(at('2026-09-29T09:00:00'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(notices(service)).toEqual(['exRight'])
    const open = () => service.view().events.filter((item) => item.code === 'alert.price' && !item.resolvedAt)
    expect(open()).toHaveLength(1)
    const other = drafts.map((draft) => ({ ...draft, lot: { ...draft.lot!, trade: 'buy-2' } }))
    service.act({ type: 'setLot', account: 'acc', trade: 'buy-2', symbol: SYMBOL, drafts: other })
    service.act({ type: 'endLots', lots: [{ account: 'acc', trade: 'buy-2', reason: 'soldOut' }] })
    expect(open()).toHaveLength(1)
    set(service)
    expect(open()).toHaveLength(0)
  })

  it('真的 A 股数据源（ashareAdapter().open()）给得出除权日，止盈止损停下', async () => {
    const fake = await startFakeAshare({ now: () => at('2025-06-27T09:00:00') })
    try {
      const { service, advanceTo } = rig({
        start: at('2025-06-20T10:00:00'),
        source: (clock) =>
          ashareAdapter({ endpoints: fake.endpoints, now: () => at('2025-06-27T09:00:00') }).open(clock),
      })
      const stop = drafts.filter((draft) => draft.lot?.role === 'stop')
      service.act({
        type: 'setLot',
        account: 'acc',
        trade: 'buy-1',
        symbol: SYMBOL,
        drafts: stop.map((draft) => ({ ...draft, lot: { ...draft.lot!, day: '2025-06-20' } })),
      })
      advanceTo(at('2025-06-27T09:00:00'))
      await vi.waitFor(() => expect(stopOf(service).lot?.ended).toBe('exRight'), { timeout: 5000 })
    } finally {
      await fake.close()
    }
  })

  it.each([
    ['买入当天', '2026-09-28T10:00:00', {}, '今天卖不出'],
    ['跌停', '2026-09-29T10:00:00', { limitDown: 9.5 }, '跌停'],
  ])('%s触发止损：下一个交易日连续竞价时还在止损价下再报一次', (_name, day, more, words) => {
    const { service, quote, advanceTo } = rig({ quotes: true })
    set(service)
    advanceTo(at(day))
    quote(9.5, more)
    expect(stopOf(service).status).toBe('triggered')
    expect(details(service).at(-1)).toContain(words)
    advanceTo(at(day) + 60_000)
    expect(stopOf(service).status).toBe('triggered')
    advanceTo(at('2026-09-30T09:20:00'))
    expect(stopOf(service).status).toBe('triggered')
    advanceTo(at('2026-09-30T09:30:01'))
    quote(9.4)
    expect(stopOf(service).status).toBe('triggered')
    expect(service.alertsView().log.filter((item) => item.alert === stopOf(service).id)).toHaveLength(2)
  })

  it('能卖的时候触发的止损只报一次', () => {
    const { service, quote, advanceTo } = rig({ quotes: true })
    set(service)
    advanceTo(at('2026-09-29T10:00:00'))
    quote(9.5)
    advanceTo(at('2026-09-30T10:00:00'))
    quote(9.4)
    expect(service.alertsView().log.filter((item) => item.alert === stopOf(service).id)).toHaveLength(1)
  })

  it('买入后除权除息：止盈止损停下要重设，跳空不当止损', async () => {
    const { service, trade, advanceTo } = rig({
      factors: async () => [{ time: Date.parse('2026-09-29T00:00:00Z'), factor: 2 }],
    })
    set(service)
    advanceTo(at('2026-09-29T09:00:00'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    advanceTo(at('2026-09-29T09:31:01'))
    trade(5)
    const view = service.alertsView()
    expect(view.alerts.map((alert) => [alert.lot?.role, alert.status, alert.lot?.ended])).toEqual([
      ['target', 'stopped', 'exRight'],
      ['stop', 'stopped', 'exRight'],
      ['due', expect.anything(), undefined],
    ])
    expect(view.log.filter((item) => item.condition !== 'date' && !item.notice)).toEqual([])
    expect(details(service).join()).toContain('除权除息')
  })
})
