// chartAdapters 注册表完整性测试（issue #11 验收）。
import { describe, expect, it } from 'vitest'
import { chartAdapters, createFallbackAdapter } from './chart-adapters'
import { LightweightChartsAdapter } from './lightweight-charts-adapter'
import { ChartAdapterFallback } from './chart-adapter-fallback'

describe('chartAdapters registry completeness', () => {
  it('has an entry for lightweight, klinecharts, and kline-orderbook', () => {
    expect(Object.keys(chartAdapters).sort()).toEqual(
      ['klinecharts', 'kline-orderbook', 'lightweight'].sort(),
    )
  })

  it('lightweight is the only active entry; its create() returns a LightweightChartsAdapter', () => {
    const entry = chartAdapters.lightweight
    expect(entry.status).toBe('active')
    if (entry.status !== 'active') throw new Error('unreachable')
    expect(entry.create()).toBeInstanceOf(LightweightChartsAdapter)
  })

  it('klinecharts and kline-orderbook are placeholder slots with a non-empty reason (no dependency installed)', () => {
    for (const key of ['klinecharts', 'kline-orderbook'] as const) {
      const entry = chartAdapters[key]
      expect(entry.status, `${key}.status`).toBe('placeholder')
      if (entry.status !== 'placeholder') throw new Error('unreachable')
      expect(entry.reason, `${key}.reason`).toBeTruthy()
    }
  })

  it('every entry is one of the two discriminated shapes (active.create is a function xor placeholder.reason is a string)', () => {
    for (const [key, entry] of Object.entries(chartAdapters)) {
      if (entry.status === 'active') {
        expect(typeof entry.create, `${key}.create`).toBe('function')
      } else {
        expect(entry.status, `${key}.status`).toBe('placeholder')
        expect(typeof entry.reason, `${key}.reason`).toBe('string')
      }
    }
  })

  it('createFallbackAdapter() returns a fresh ChartAdapterFallback instance each call', () => {
    const a = createFallbackAdapter()
    const b = createFallbackAdapter()
    expect(a).toBeInstanceOf(ChartAdapterFallback)
    expect(b).toBeInstanceOf(ChartAdapterFallback)
    expect(a).not.toBe(b)
  })
})
