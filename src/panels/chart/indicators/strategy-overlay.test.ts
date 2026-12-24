// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { adjustBars } from '@katanaview/market/adjust'
import { simFactors } from '@katanaview/market/sim'
import { intervalCadence, runFingerprint } from './strategy-overlay'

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

describe('回测的重跑指纹（#3039：回测口径跟图上的复权开关一致）', () => {
  // 模拟深主板 004998 在 2026-06-15 除权（10 送 3 派 5）：用模拟的后复权因子把同一段日线换成前复权，头尾时刻不变。
  const DAY = 86_400_000
  const start = Date.parse('2026-06-10T00:00:00Z')
  const raw = Array.from({ length: 6 }, (_, index) => ({
    time: start + index * DAY,
    open: 10,
    high: 10.2,
    low: 9.8,
    close: 10,
    volume: 1000,
  }))
  const factors = simFactors('004998.XSHE')
  const forward = adjustBars(raw, factors, 'forward')

  it('切复权：头尾时刻不变，指纹也变（原来只看根数与头尾时刻，报告不重跑）', () => {
    expect(forward[0]!.time).toBe(raw[0]!.time)
    expect(forward[0]!.open).not.toBe(raw[0]!.open)
    expect(runFingerprint(forward, 'forward')).not.toBe(runFingerprint(raw, 'none'))
    // 先换方式、K 线还没到：也重跑一次（价没换时结果相同，报告上写的口径跟着变）。
    expect(runFingerprint(raw, 'forward')).not.toBe(runFingerprint(raw, 'none'))
  })

  it('同一段 K 线、同一个方式：指纹不变，不重跑', () => {
    expect(runFingerprint([...raw], 'none')).toBe(runFingerprint(raw, 'none'))
    expect(runFingerprint([], 'none')).toBe('0')
  })
})
