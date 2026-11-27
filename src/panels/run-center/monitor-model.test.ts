// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Component } from '../../connections/monitor'
import {
  ageText,
  countOpenPositions,
  estopTone,
  eventWindow,
  EVENTS_MAX,
  EVENTS_SHOWN,
  hasLiveInstance,
  lateShareText,
  latencyReadout,
  linkLed,
  milliseconds,
  percent,
  sortComponents,
} from './monitor-model'

const component = (over: Partial<Component>): Component =>
  ({ id: 'a', kind: 'connection', name: 'a', state: 'up', stale: false, ...over }) as Component

describe('监控页的读数', () => {
  it('灯：断了红、在线绿、心跳超时黄、没报过灭', () => {
    expect(linkLed('down', false)).toBe('danger')
    expect(linkLed('up', false)).toBe('ok')
    expect(linkLed('up', true)).toBe('warn')
    expect(linkLed('unknown', false)).toBe('off')
  })

  it('没有数据是 null，不是 0', () => {
    expect(milliseconds(null)).toBeNull()
    expect(milliseconds(undefined)).toBeNull()
    expect(milliseconds(0)).toBe('0.0')
    expect(milliseconds(12.4)).toBe('12')
    expect(ageText(null, 1000)).toBeNull()
    expect(percent(null)).toBeNull()
    expect(percent(0.456)).toBe(46)
  })

  it('晚到占比写成百分数：没有样本是 null，有过晚到不写成 0（#2415）', () => {
    expect(lateShareText(null)).toBeNull()
    expect(lateShareText(undefined)).toBeNull()
    expect(lateShareText(Number.NaN)).toBeNull()
    expect(lateShareText(0)).toBe('0%')
    expect(lateShareText(0.0001)).toBe('<0.1%')
    expect(lateShareText(0.002)).toBe('0.2%')
    expect(lateShareText(0.15)).toBe('15%')
    expect(lateShareText(1)).toBe('100%')
  })

  it('延迟读数：列上 p50 · p99 · max，p95 与样本数留给悬停；晚到 > 0 才警示；没有样本是 null', () => {
    expect(latencyReadout(null)).toBeNull()
    expect(latencyReadout({ p50: 5.4, p95: 20, p99: 5659, max: 8000, lateShare: 0.15, count: 40 })).toEqual({
      p50: '5.4',
      p95: '20',
      p99: '5659',
      max: '8000',
      count: 40,
      late: '15%',
      lateWarn: true,
    })
    expect(latencyReadout({ p50: 1.8, p95: 3, p99: 8, max: 9, lateShare: 0, count: 40 })).toMatchObject({
      late: '0%',
      lateWarn: false,
    })
  })

  it('多久之前：秒、分、时', () => {
    expect(ageText(1000, 4000)).toEqual({ unit: 's', value: 3 })
    expect(ageText(0, 125_000)).toEqual({ unit: 'm', value: 2 })
    expect(ageText(0, 7_300_000)).toEqual({ unit: 'h', value: 2 })
    expect(ageText(5000, 1000)).toEqual({ unit: 's', value: 0 })
  })

  it('异常的排最前', () => {
    const sorted = sortComponents([
      component({ id: 'ok', name: 'ok' }),
      component({ id: 'off', name: 'off', state: 'unknown' }),
      component({ id: 'bad', name: 'bad', state: 'down' }),
    ])
    expect(sorted.map((item) => item.id)).toEqual(['bad', 'ok', 'off'])
  })
})

describe('急停常驻，颜色按有没有东西可停（#2358 审查）', () => {
  it('没停的实例：运行、暂停、只停开仓、风控暂停、出错都算；全停了或没有不算', () => {
    expect(hasLiveInstance([])).toBe(false)
    expect(hasLiveInstance([{ state: 'stopped' }, { state: 'stopped' }])).toBe(false)
    for (const state of ['running', 'paused', 'entries_stopped', 'risk_paused', 'error'])
      expect(hasLiveInstance([{ state: 'stopped' }, { state }])).toBe(true)
  })

  it('没有没停的实例、活动挂单、未平仓位：中性；任一成立：危险色', () => {
    const none = { instances: [], workingOrders: 0, openPositions: 0 }
    expect(estopTone(none)).toBe('neutral')
    expect(estopTone({ ...none, instances: [{ state: 'stopped' }] })).toBe('neutral')
    expect(estopTone({ ...none, instances: [{ state: 'paused' }] })).toBe('danger')
    expect(estopTone({ ...none, workingOrders: 1 })).toBe('danger')
    expect(estopTone({ ...none, openPositions: 2 })).toBe('danger')
    expect(estopTone({ instances: [{ state: 'running' }], workingOrders: 3, openPositions: 1 })).toBe('danger')
  })

  it('台账读不到（挂单或仓位数是 null）时不知道有没有，按危险色；即使实例都停了', () => {
    const stopped = [{ state: 'stopped' }]
    expect(estopTone({ instances: stopped, workingOrders: null, openPositions: 0 })).toBe('danger')
    expect(estopTone({ instances: stopped, workingOrders: 0, openPositions: null })).toBe('danger')
    expect(estopTone({ instances: [], workingOrders: null, openPositions: null })).toBe('danger')
    // 监控也读不到：实例的状况不知道，同样按危险色
    expect(estopTone({ instances: null, workingOrders: 0, openPositions: 0 })).toBe('danger')
  })

  it('未平仓位：数量不是 0 的行才算（平掉的腿留着一行，数量是 0）；读不出数的不当 0', () => {
    expect(countOpenPositions([])).toBe(0)
    expect(countOpenPositions([{ qty: '0' }, { qty: '0.000' }])).toBe(0)
    expect(countOpenPositions([{ qty: '0' }, { qty: '1.5' }, { qty: '-2' }])).toBe(2)
    expect(countOpenPositions([{ qty: 'abc' }])).toBe(1)
  })
})

describe('事件流列几条：超出的不悄悄丢（#2358 审查）', () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => i)
  it('收起列最近几条，展开列到上限；不够多就没有展开钮', () => {
    expect(eventWindow(list(3), false)).toEqual({ shown: [0, 1, 2], beyond: 0, canExpand: false })
    expect(eventWindow(list(EVENTS_SHOWN), false).canExpand).toBe(false)
    const some = eventWindow(list(20), false)
    expect(some.shown).toHaveLength(EVENTS_SHOWN)
    expect(some.canExpand).toBe(true)
    expect(eventWindow(list(20), true)).toMatchObject({ beyond: 0 })
    expect(eventWindow(list(20), true).shown).toHaveLength(20)
  })

  it('超过上限：展开只列最近 EVENTS_MAX 条，beyond 是列不下的条数', () => {
    const window = eventWindow(list(EVENTS_MAX + 7), true)
    expect(window.shown).toHaveLength(EVENTS_MAX)
    expect(window.shown[0]).toBe(0)
    expect(window.beyond).toBe(7)
    expect(eventWindow(list(EVENTS_MAX + 7), false).beyond).toBe(7)
    expect(eventWindow(list(EVENTS_MAX), true).beyond).toBe(0)
  })
})

describe('价格提醒的状态、颜色与排序', () => {
  it('已升级压过已触发；颜色只有亮、暗、琥珀三档', async () => {
    const { alertState, ALERT_TONE } = await import('./monitor-model')
    expect(alertState('triggered', false, true)).toBe('escalated')
    expect(alertState('active', true, false)).toBe('muted')
    expect(alertState('active', false, false)).toBe('active')
    expect(ALERT_TONE.active).toBe('bright')
    expect([ALERT_TONE.stopped, ALERT_TONE.expired, ALERT_TONE.muted]).toEqual(['dim', 'dim', 'dim'])
    expect([ALERT_TONE.triggered, ALERT_TONE.escalated]).toEqual(['amber', 'amber'])
  })

  it('搜索按名称或品种，排序按时间、状态、名称', async () => {
    const { filterSortAlerts } = await import('./monitor-model')
    const items = [
      { name: 'B 上穿 1', symbol: 'BTC', state: 'active' as const, time: 1 },
      { name: 'A 下穿 2', symbol: 'ETH', state: 'escalated' as const, time: 2 },
    ]
    expect(filterSortAlerts(items, 'eth', 'time').map((i) => i.symbol)).toEqual(['ETH'])
    expect(filterSortAlerts(items, '', 'time').map((i) => i.symbol)).toEqual(['ETH', 'BTC'])
    expect(filterSortAlerts(items, '', 'status').map((i) => i.symbol)).toEqual(['ETH', 'BTC'])
    expect(filterSortAlerts(items, '', 'name').map((i) => i.symbol)).toEqual(['ETH', 'BTC'])
  })
})
