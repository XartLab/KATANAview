// SPDX-License-Identifier: AGPL-3.0-only
// 用户登记的场所（#2258）：品种 id 的场所不在内置登记表里，套件默认判 instrument-id 不合格；源另外声明认这个场所时才通过。
import { describe, expect, it } from 'vite-plus/test'
import { auditLiveRecords } from './test-audit.ts'
import { checkEnvelope } from './test-invariants.ts'

describe('用户登记的场所', () => {
  it('内置表以外的场所：不声明就报 instrument-id，声明了就过', () => {
    const asked = { schema: 'ohlcv-1m' as const, instrument: 'BTCUSDT.MYEX' }
    expect(checkEnvelope([], asked).map((violation) => violation.rule)).toEqual(['instrument-id'])
    expect(checkEnvelope([], { ...asked, venues: ['MYEX'] })).toEqual([])
    expect(checkEnvelope([], { ...asked, venues: ['OTHER'] }).map((violation) => violation.rule)).toEqual([
      'instrument-id',
    ])
  })

  it('实时收到的一批按标准检查：同一根 K 线的最高价降了被抓到', () => {
    const bar = (high: bigint) => ({
      hd: { rtype: 0x21, ts_event: 1_759_741_200_000_000_000n, instrument: 'BTCUSDT.MYEX' },
      open: 100n * 10n ** 9n,
      high: high * 10n ** 9n,
      low: 99n * 10n ** 9n,
      close: 100n * 10n ** 9n,
      volume: 1n,
    })
    expect(auditLiveRecords('ohlcv-1m', 'BTCUSDT.MYEX', [bar(101n), bar(102n)], ['MYEX'])).toEqual([])
    expect(
      auditLiveRecords('ohlcv-1m', 'BTCUSDT.MYEX', [bar(102n), bar(101n)], ['MYEX']).map((violation) => violation.rule),
    ).toEqual(['live-ohlcv-replace'])
  })
})
