// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnFieldsOf } from './cn-columns'

describe('自选的 A 股列数据', () => {
  const snapshot = [
    { symbol: '600519.XSHG', turnoverRate: 0.34, volumeRatio: 1.04, marketCap: 2e12, floatMarketCap: 2e12 },
    { symbol: '000001.XSHE', turnoverRate: null, volumeRatio: 0.8, marketCap: null, floatMarketCap: null },
  ]
  it('快照的数原样取，空的是 null', () => {
    const map = cnFieldsOf(snapshot, null)
    expect(map.get('600519.XSHG')).toMatchObject({ turnoverRate: 0.34, volumeRatio: 1.04, marketCap: 2e12 })
    expect(map.get('000001.XSHE')).toMatchObject({ turnoverRate: null, volumeRatio: 0.8 })
  })
  it('涨停池没取到时连板数是 null，取到了不在里面的是 0', () => {
    expect(cnFieldsOf(snapshot, null).get('600519.XSHG')?.streak).toBeNull()
    const map = cnFieldsOf(snapshot, [{ symbol: '000001.XSHE', streak: 3 }])
    expect(map.get('000001.XSHE')?.streak).toBe(3)
    expect(map.get('600519.XSHG')?.streak).toBe(0)
  })
  it('只在涨停池里的票（快照没有）也有连板数', () => {
    const map = cnFieldsOf([], [{ symbol: '300001.XSHE', streak: 2 }])
    expect(map.get('300001.XSHE')).toMatchObject({ streak: 2, turnoverRate: null })
  })
})
