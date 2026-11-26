// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Component } from '../../connections/monitor'
import { ageText, hasLiveInstance, linkLed, milliseconds, percent, sortComponents } from './monitor-model'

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

describe('急停什么时候摆出来（#2355）', () => {
  it('没有实例、或实例都停了：不摆；有一个没停的（运行、暂停、只停开仓、风控暂停、出错）就摆', () => {
    expect(hasLiveInstance([])).toBe(false)
    expect(hasLiveInstance([{ state: 'stopped' }, { state: 'stopped' }])).toBe(false)
    for (const state of ['running', 'paused', 'entries_stopped', 'risk_paused', 'error'])
      expect(hasLiveInstance([{ state: 'stopped' }, { state }])).toBe(true)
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
