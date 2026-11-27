// SPDX-License-Identifier: AGPL-3.0-only
import type { AshareRule } from '@katanaview/alerts'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import { describe, expect, it } from 'vite-plus/test'
import type { SourceScope } from '../sources.ts'
import { createAlertStore } from '../alerts/store.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createAshareMonitor, inContinuousTrading, sessionStartOf } from './ashare-monitor.ts'
import { createEventLog, type MonitorEvent } from './events.ts'

// A 股监控规则在服务端的判定：用假的数据源按数据集给表，手动时钟拨钟点。数据集的真假、页面、推送都不在这里（推送在 service.test.ts，浏览器在 e2e）。

/** 北京时间的那一刻（毫秒）；2026-11-27 是周五、交易日。 */
const at = (clock: string) => Date.parse(`2026-11-27T${clock}+08:00`)

const info: SourceInfo = {
  id: 'cn',
  venues: ['XSHG', 'XSHE'],
  name: 'A 股',
  scope: 'test',
  note: '',
  firstTime: 0,
  state: 'ready',
  capabilities: {},
  datasets: [{ id: 'cn.snapshot' }] as never,
}

const table = (dataset: string, rows: DatasetRow[], asOf = 0): DatasetTable =>
  ({ dataset, asOf, availableAt: asOf, source: { provider: 'fake', fallback: false }, rows }) as DatasetTable

function rig(start = at('10:00')) {
  let now = start
  const ticks: (() => void)[] = []
  const tables = new Map<string, DatasetTable | Error>()
  const calls: { dataset: string; params: Record<string, unknown> }[] = []
  const source = {
    query: async (dataset: string, params: Record<string, unknown>) => {
      calls.push({ dataset, params })
      const key = dataset === 'cn.boardMembers' ? `${dataset}:${String(params.board)}` : dataset
      const found = tables.get(key) ?? tables.get(dataset)
      if (!found) throw new Error(`no table for ${key}`)
      if (found instanceof Error) throw found
      return found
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
  } as unknown as Pick<SourceScope, 'clock' | 'sources' | 'resolve'>
  const store = createAlertStore({
    vault: createMemoryVault(),
    now: () => now,
    newId: () => `r${ticks.length}-${calls.length}-${Math.random()}`,
  })
  const log = createEventLog(() => now)
  const seen: MonitorEvent[] = []
  log.subscribe((event) => seen.push(event))
  const monitor = createAshareMonitor({ scope, store, events: log })
  return {
    store,
    monitor,
    tables,
    calls,
    events: seen,
    set: (value: number) => (now = value),
    /** 拨钟点并让时钟的定时器响一次，等这一轮完。 */
    async advance(to: string) {
      now = at(to)
      for (const tick of ticks) tick()
      await monitor.settled()
    },
  }
}

const row = (symbol: string, extra: DatasetRow = {}): DatasetRow => ({
  symbol,
  name: `名${symbol}`,
  last: 10,
  changePercent: 1,
  ...extra,
})
const limitUpRule = (extra: Record<string, unknown> = {}) => ({
  name: '板块内任一只涨停',
  type: 'price',
  scope: 'sector',
  board: { code: 'new_x', name: '某板块' },
  conditions: [{ field: 'limitUp', op: 'truth' }],
  ...extra,
})
const add = (store: ReturnType<typeof rig>['store'], input: Record<string, unknown>) =>
  store.addAshareRule(input) as AshareRule

describe('交易时段', () => {
  it('只有连续竞价里判：午休、集合竞价、盘后、休市都不判', () => {
    expect(inContinuousTrading(at('10:00'))).toBe(true)
    expect(inContinuousTrading(at('13:30'))).toBe(true)
    expect(inContinuousTrading(at('12:00'))).toBe(false)
    expect(inContinuousTrading(at('09:20'))).toBe(false)
    expect(inContinuousTrading(at('15:30'))).toBe(false)
    // 周六
    expect(inContinuousTrading(Date.parse('2026-11-28T10:00:00+08:00'))).toBe(false)
  })

  it('时段起点：上午 9:30，下午 13:00', () => {
    expect(sessionStartOf(at('10:15'))).toBe(at('09:30'))
    expect(sessionStartOf(at('13:20'))).toBe(at('13:00'))
    expect(sessionStartOf(at('11:29'))).toBe(at('09:30'))
  })
})

describe('一轮判定', () => {
  const data = (t: ReturnType<typeof rig>) => {
    t.tables.set('cn.snapshot', table('cn.snapshot', [row('A.XSHG'), row('B.XSHG'), row('Z.XSHE')], 1))
    t.tables.set(
      'cn.limitUp',
      table('cn.limitUp', [
        row('B.XSHG', { price: 11, sealAmount: 5e7 }),
        row('Z.XSHE', { price: 11, sealAmount: 9e7 }),
      ]),
    )
    t.tables.set('cn.broken', table('cn.broken', []))
    t.tables.set('cn.limitDown', table('cn.limitDown', []))
    t.tables.set('cn.boardMembers:new_x', table('cn.boardMembers', [row('A.XSHG'), row('B.XSHG')]))
  }

  it('板块内任一只涨停：只报板块成分里的那一只，事件带规则名、对象、消息', async () => {
    const t = rig()
    data(t)
    add(t.store, limitUpRule({ to: ['d1'] }))
    await t.advance('10:00')
    expect(t.events).toHaveLength(1)
    expect(t.events[0]).toMatchObject({ tier: 'notice', code: 'alert.ashare', subject: '板块内任一只涨停', to: ['d1'] })
    expect(t.events[0]!.detail).toContain('命中 涨停')
    expect(t.events[0]!.detail).toContain('名B.XSHG（B.XSHG）')
  })

  it('重要级别是 action；不点渠道就没有 to', async () => {
    const t = rig()
    data(t)
    add(t.store, limitUpRule({ severity: 'critical' }))
    await t.advance('10:00')
    expect(t.events[0]).toMatchObject({ tier: 'action', needsAction: true })
    expect('to' in t.events[0]!).toBe(false)
  })

  it('冷却期内下一轮不再报，过了冷却期再报', async () => {
    const t = rig()
    data(t)
    add(t.store, limitUpRule({ cooldownSeconds: 600 }))
    await t.advance('10:00')
    await t.advance('10:05')
    expect(t.events).toHaveLength(1)
    await t.advance('10:11')
    expect(t.events).toHaveLength(2)
  })

  it('封单额低于线才报', async () => {
    const t = rig()
    data(t)
    add(t.store, { name: '炸板预警', type: 'ladder', scope: 'all', direction: 'up', threshold: 6e7 })
    await t.advance('10:00')
    expect(t.events.map((event) => event.detail)).toEqual([
      expect.stringContaining('炸板预警 · 封单额 5,000 万元 ≤ 6,000 万元'),
    ])
  })

  it('不在连续竞价里：不取数据，也不出事件', async () => {
    const t = rig(at('12:00'))
    data(t)
    add(t.store, limitUpRule())
    await t.advance('12:00')
    await t.advance('12:30')
    expect(t.events).toEqual([])
    expect(t.calls).toEqual([])
  })

  it('用不到的数据不取：只有涨停条件的规则不取板块表与异动', async () => {
    const t = rig()
    data(t)
    add(t.store, limitUpRule())
    await t.advance('10:00')
    expect(new Set(t.calls.map((call) => call.dataset))).toEqual(
      new Set(['cn.snapshot', 'cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.boardMembers']),
    )
  })

  it('板块成分取不到：这条规则这一轮不判，不退化成全市场；别的规则照常', async () => {
    const t = rig()
    data(t)
    t.tables.set('cn.boardMembers:new_x', new Error('upstream down'))
    add(t.store, limitUpRule())
    add(t.store, { name: '全市场涨停', type: 'price', scope: 'all', conditions: [{ field: 'limitUp', op: 'truth' }] })
    await t.advance('10:00')
    expect(t.events.map((event) => event.subject)).toEqual(['全市场涨停', '全市场涨停'])
  })

  it('一张表取不到不拖垮别的：涨停池挂了，只用快照的条件照常判', async () => {
    const t = rig()
    data(t)
    t.tables.set('cn.limitUp', new Error('pool down'))
    add(t.store, {
      name: '涨幅',
      type: 'market',
      scope: 'all',
      conditions: [{ field: 'changePercent', op: '>=', value: 1 }],
    })
    add(t.store, { name: '涨停', type: 'price', scope: 'all', conditions: [{ field: 'limitUp', op: 'truth' }] })
    await t.advance('10:00')
    expect(new Set(t.events.map((event) => event.subject))).toEqual(new Set(['涨幅']))
  })

  it('停用的规则不判；改了规则（changed）马上判一轮、冷却清掉', async () => {
    const t = rig()
    data(t)
    const rule = add(t.store, limitUpRule({ enabled: false }))
    await t.advance('10:00')
    expect(t.events).toEqual([])
    t.store.editAshareRule(rule.id, { enabled: true })
    t.monitor.changed(rule.id)
    await t.monitor.settled()
    expect(t.events).toHaveLength(1)
    t.monitor.changed(rule.id)
    await t.monitor.settled()
    expect(t.events).toHaveLength(2)
  })

  it('日期提醒不要数据源也能判，每天一次', async () => {
    const t = rig()
    add(t.store, { name: '到期', type: 'date', symbols: ['A.XSHG'], remindDate: '2026-11-28', leadDays: 2 })
    await t.advance('10:00')
    await t.advance('10:30')
    expect(t.events).toHaveLength(1)
    expect(t.events[0]!.detail).toContain('1 天后到期')
  })
})

describe('盘口异动', () => {
  it('新出现的行才报；只取规则挂的几类，回封连带取封与开', async () => {
    const t = rig()
    t.tables.set('cn.snapshot', table('cn.snapshot', [], 1))
    t.tables.set(
      'cn.changes',
      table('cn.changes', [
        { time: at('09:45'), symbol: 'A.XSHG', name: '甲', type: 'limit_up_seal', price: 10, changePercent: 10 },
      ]),
    )
    add(t.store, { name: '回封', type: 'abnormal', scope: 'all', events: ['resealed'], cooldownSeconds: 0 })
    await t.advance('10:00')
    expect(t.calls.find((call) => call.dataset === 'cn.changes')!.params).toEqual({
      types: ['limit_up_open', 'limit_up_seal'],
    })
    expect(t.events).toEqual([])
    t.tables.set(
      'cn.changes',
      table('cn.changes', [
        { time: at('09:45'), symbol: 'A.XSHG', name: '甲', type: 'limit_up_seal', price: 10, changePercent: 10 },
        { time: at('10:01'), symbol: 'A.XSHG', name: '甲', type: 'limit_up_open', price: 10, changePercent: 9 },
        { time: at('10:02'), symbol: 'A.XSHG', name: '甲', type: 'limit_up_seal', price: 10, changePercent: 10 },
      ]),
    )
    await t.advance('10:03')
    expect(t.events.map((event) => event.detail)).toEqual([expect.stringContaining('回封 · 甲（A.XSHG）')])
  })
})
