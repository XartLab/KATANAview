// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Component } from '../../connections/monitor'
import { ageText, linkLed, milliseconds, percent, sortComponents } from './monitor-model'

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
