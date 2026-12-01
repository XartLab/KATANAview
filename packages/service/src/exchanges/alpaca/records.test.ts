// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { FLAGS, RTYPE } from '@katanaview/market/wire/standard/records'
import { UNDEF_PRICE, fromFixed } from '@katanaview/market/wire/standard/fixed'
import { barRecord, quoteRecord, parseNs, tradeRecord } from './records.ts'

// 线上样本的形状读自 Alpaca 文档 2026-11-15（endpoints.ts 的出处）；数值是合成的。

describe('parseNs', () => {
  it('RFC-3339 到纳秒；带时区偏移的换成 UTC', () => {
    expect(parseNs('2026-11-13T14:30:00.123456789Z')).toBe(1_794_580_200_123_456_789n)
    expect(parseNs('2026-11-13T09:30:00-05:00')).toBe(parseNs('2026-11-13T14:30:00Z'))
    expect(parseNs('2026-11-13 14:30')).toBeNull()
    expect(parseNs(5)).toBeNull()
  })
})

describe('tradeRecord', () => {
  const raw = { i: 96921, x: 'D', p: 126.55, s: 1, t: '2026-11-13T14:30:01.5Z', c: ['@'], z: 'C' }
  it('定点价、纳秒时间；没有主动方；成交编号带上交易所', () => {
    const record = tradeRecord(raw, 'AAPL.XNAS', { recv: parseNs('2026-11-13T14:30:01.6Z')! })!
    expect(record.hd).toMatchObject({ rtype: RTYPE.trades, instrument: 'AAPL.XNAS' })
    expect(fromFixed(record.price)).toBe(126.55)
    expect(record.side).toBe('N')
    expect(record.flags).toBe(0)
    expect(record.x_trade_id).toBe('D:96921')
  })
  it('收到时间早于事件时间：记成事件时间并带 BAD_TS_RECV', () => {
    const record = tradeRecord(raw, 'AAPL.XNAS', { recv: 0n })!
    expect(record.ts_recv).toBe(record.hd.ts_event)
    expect(record.flags & FLAGS.BAD_TS_RECV).toBeTruthy()
  })
  it('价或量不是正数、时间读不懂：丢掉', () => {
    expect(tradeRecord({ ...raw, p: 0 }, 'AAPL.XNAS')).toBeNull()
    expect(tradeRecord({ ...raw, s: -1 }, 'AAPL.XNAS')).toBeNull()
    expect(tradeRecord({ ...raw, t: 'x' }, 'AAPL.XNAS')).toBeNull()
  })
})

describe('quoteRecord', () => {
  it('买一卖一放进 mbp-1 的第 0 档；0 价是这一边没有报价', () => {
    const record = quoteRecord({ bp: 126.5, bs: 3, ap: 0, as: 0, t: '2026-11-13T14:30:01Z' }, 'AAPL.XNAS')!
    expect(record.levels[0].ask_px).toBe(UNDEF_PRICE)
    expect(fromFixed(record.levels[0].bid_px)).toBe(126.5)
    expect(record.flags & FLAGS.TOB).toBeTruthy()
  })
  it('买价不低于卖价：标 MAYBE_BAD_BOOK，不丢', () => {
    const record = quoteRecord({ bp: 127, bs: 1, ap: 126, as: 1, t: '2026-11-13T14:30:01Z' }, 'AAPL.XNAS')!
    expect(record.flags & FLAGS.MAYBE_BAD_BOOK).toBeTruthy()
  })
})

describe('barRecord', () => {
  it('日线的时间取美东日期的 UTC 零点（冬令时的 05:00Z 与夏令时的 04:00Z 是同一天）', () => {
    const winter = barRecord({ t: '2026-11-13T05:00:00Z', o: 1, h: 2, l: 1, c: 2, v: 10 }, 'ohlcv-1d', 'AAPL.XNAS')!
    const summer = barRecord({ t: '2026-07-13T04:00:00Z', o: 1, h: 2, l: 1, c: 2, v: 10 }, 'ohlcv-1d', 'AAPL.XNAS')!
    expect(winter.hd.ts_event).toBe(BigInt(Date.UTC(2026, 10, 13)) * 1_000_000n)
    expect(summer.hd.ts_event).toBe(BigInt(Date.UTC(2026, 6, 13)) * 1_000_000n)
  })
  it('开高低收自相矛盾的丢掉', () => {
    expect(barRecord({ t: '2026-11-13T14:30:00Z', o: 1, h: 0.5, l: 1, c: 2, v: 1 }, 'ohlcv-1m', 'AAPL.XNAS')).toBeNull()
  })
})
