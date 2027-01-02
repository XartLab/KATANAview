// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { launchContextKey, launchParamItems } from './paper-launch-model'

describe('launchParamItems', () => {
  it('prefers declared schema titles and order, appending any extra input keys', () => {
    const items = launchParamItems({ slowLen: 6, fastLen: 7, extra: true }, [
      { id: 'fastLen', title: '快线' },
      { id: 'slowLen', title: '慢线' },
      { id: 'unused', title: '未传入' },
    ])
    expect(items).toEqual([
      { id: 'fastLen', label: '快线', value: 7 },
      { id: 'slowLen', label: '慢线', value: 6 },
      { id: 'extra', label: 'extra', value: true },
    ])
  })

  it('falls back to raw input keys when schema is absent or title is empty', () => {
    expect(launchParamItems({ fastLen: 3 }, [{ id: 'fastLen', title: '  ' }])).toEqual([
      { id: 'fastLen', label: 'fastLen', value: 3 },
    ])
    expect(launchParamItems({ a: 1, b: 'ema' })).toEqual([
      { id: 'a', label: 'a', value: 1 },
      { id: 'b', label: 'b', value: 'ema' },
    ])
  })
})

describe('launchContextKey', () => {
  const base = {
    name: 'J14均线交叉',
    instrument: 'BTCUSDT-PERP.OKX',
    interval: 'M1',
    source: 'strategy("J14均线交叉")',
    inputs: { fastLen: 3, slowLen: 8 },
  }

  it('is stable across input key insertion order', () => {
    expect(launchContextKey(base)).toBe(launchContextKey({ ...base, inputs: { slowLen: 8, fastLen: 3 } }))
  })

  it('changes when tuned parameters, timeframe, or script change', () => {
    expect(launchContextKey({ ...base, inputs: { fastLen: 7, slowLen: 6 } })).not.toBe(launchContextKey(base))
    expect(launchContextKey({ ...base, interval: 'H1' })).not.toBe(launchContextKey(base))
    expect(launchContextKey({ ...base, source: 'strategy("other")' })).not.toBe(launchContextKey(base))
  })
})
