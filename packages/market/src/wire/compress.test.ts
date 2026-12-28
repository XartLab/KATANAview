// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compressKindOf } from './compress.ts'

describe('哪些通道的帧按设置压缩', () => {
  it('K 线按周期分：秒、分钟、小时算分时，日、周、月、年算日 K，历史与订阅一样', () => {
    for (const op of ['bars.get', 'bars.subscribe']) {
      for (const interval of ['S1', 'M1', 'M45', 'H1', 'H12']) expect(compressKindOf(op, { interval })).toBe('intraday')
      for (const interval of ['D', 'D3', 'W', 'MN', 'MN3', 'Y']) expect(compressKindOf(op, { interval })).toBe('daily')
    }
  })

  it('不认识的周期、没写周期、别的 op 都不压', () => {
    expect(compressKindOf('bars.get', { interval: 'X9' })).toBeNull()
    expect(compressKindOf('bars.get', { interval: 'M0' })).toBeNull()
    expect(compressKindOf('bars.get', {})).toBeNull()
    expect(compressKindOf('trades.subscribe', { interval: 'M1' })).toBeNull()
    expect(compressKindOf('depth.subscribe', {})).toBeNull()
  })

  it('分时数据集算分时，别的数据集不压', () => {
    expect(compressKindOf('query.get', { dataset: 'cn.intraday' })).toBe('intraday')
    expect(compressKindOf('query.get', { dataset: 'cn.snapshot' })).toBeNull()
    expect(compressKindOf('query.get', { dataset: 3 })).toBeNull()
  })
})
