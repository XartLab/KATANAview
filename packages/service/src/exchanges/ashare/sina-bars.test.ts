// SPDX-License-Identifier: AGPL-3.0-only
// 新浪 K 线的解析：样本照 2026-12-30 实拉的形状。
import { describe, expect, it } from 'vite-plus/test'
import { parseSinaBars } from './sina-bars.ts'

const row = { open: '1510.000', high: '1520.000', low: '1500.000', close: '1512.000', volume: '27129445' }

describe('新浪 K 线', () => {
  it('日线按日期，量是股、照收', () => {
    expect(parseSinaBars([{ day: '2026-12-17', ...row }], { kind: 'daily', unit: 'day' })).toEqual([
      { time: Date.parse('2026-12-17T00:00:00Z'), open: 1510, high: 1520, low: 1500, close: 1512, volume: 27129445 },
    ])
  })
  it('分钟线标的是结束时刻，换成开盘时间', () => {
    const [bar] = parseSinaBars([{ day: '2026-12-17 09:35:00', ...row }], { kind: 'minute', minutes: 5 })
    expect(bar!.time).toBe(Date.parse('2026-12-17T01:30:00Z'))
  })
  it('没有的代码回 null 是没有数据；形状不对就报错，不出坏柱', () => {
    expect(parseSinaBars(null, { kind: 'daily', unit: 'day' })).toEqual([])
    expect(() => parseSinaBars({}, { kind: 'daily', unit: 'day' })).toThrow()
    expect(() => parseSinaBars([{ day: '2026-12-17', ...row, close: '--' }], { kind: 'daily', unit: 'day' })).toThrow()
  })
})
