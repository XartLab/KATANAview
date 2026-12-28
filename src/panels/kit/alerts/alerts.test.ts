// SPDX-License-Identifier: AGPL-3.0-only
import { ALERT_CONDITIONS, ALERT_REPEATS, ALERT_STATUSES, ALERT_WINDOWS, type AlertRule } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import { CONDITIONS, REPEATS, STATUSES, WINDOWS, describeRule } from './alerts'

const rule = (patch: Partial<AlertRule>): AlertRule => ({
  condition: 'above',
  price: 100,
  upper: null,
  window: null,
  ...patch,
})

describe('价格提醒的中文名', () => {
  it('条件的写法', () => {
    const plain = (value: number) => value.toFixed(1)
    expect(describeRule(rule({ condition: 'cross' }), plain)).toBe('穿越 100.0')
    expect(describeRule(rule({ condition: 'exit', upper: 110 }), plain)).toBe('离开通道 100.0–110.0')
    expect(describeRule(rule({ condition: 'down', price: 5, window: 3_600_000 }), plain)).toBe('下跌 5.0 / 1 小时')
    expect(describeRule(rule({ condition: 'upPct', price: 2, window: 60_000 }), plain)).toBe('上涨 2% / 1 分钟')
  })

  it('每张表的 id 与 @katanaview/alerts 里的列表一一对应、顺序相同', () => {
    expect(CONDITIONS.map(([id]) => id)).toEqual(ALERT_CONDITIONS)
    expect(REPEATS.map(([id]) => id)).toEqual(ALERT_REPEATS)
    expect(WINDOWS.map(([ms]) => ms)).toEqual(ALERT_WINDOWS)
    expect(STATUSES.map(([id]) => id)).toEqual(ALERT_STATUSES)
  })
})
