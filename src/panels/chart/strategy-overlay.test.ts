// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { intervalCadence } from './strategy-overlay'

describe('图表周期的粗细', () => {
  it('周、月（含年）是 coarse，日线是 daily，分钟小时与非时间柱按日内', () => {
    expect(intervalCadence('W')).toBe('coarse')
    expect(intervalCadence('MN')).toBe('coarse')
    expect(intervalCadence('Y')).toBe('coarse')
    expect(intervalCadence('D')).toBe('daily')
    expect(intervalCadence('M1')).toBe('intraday')
    expect(intervalCadence('H4')).toBe('intraday')
    expect(intervalCadence(null)).toBe('intraday')
  })
})
