// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  NotRepresentableError,
  barToOhlcv,
  instrumentIdOfRef,
  intervalOfOhlcvSchema,
  ohlcvSchemaOfInterval,
  ohlcvToBar,
  refOfInstrumentId,
} from './bars-standard.ts'
import { parseRecords } from './wire/standard/index.ts'

const ID = '600519.XSHG'
const bar = { time: 1_781_481_600_000, open: 1500.5, high: 1520, low: 1490.01, close: 1510.1, volume: 123456 }

describe('K 线与标准 ohlcv 记录的转换', () => {
  it('换过去再换回来逐位相等，记录符合标准的校验', () => {
    const record = barToOhlcv('ohlcv-1d', ID, bar)
    expect(
      parseRecords('ohlcv-1d', [
        JSON.parse(JSON.stringify(record, (_, v) => (typeof v === 'bigint' ? v.toString() : v))),
      ]),
    ).toHaveLength(1)
    expect(ohlcvToBar(record)).toEqual(bar)
    expect(record.open).toBe(1_500_500_000_000n)
  })

  it('0.1 + 0.2 这类浮点误差的产物装不下（不凑整）', () => {
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, volume: 0.1 + 0.2 })).toThrow(NotRepresentableError)
  })

  it('precision: nearest（体检用）：浮点噪声与超大数收下并按 1e-9 取整，报告是哪个字段；默认仍然无损', () => {
    const rounded: string[] = []
    const record = barToOhlcv(
      'ohlcv-1d',
      ID,
      { ...bar, volume: 0.1 + 0.2, high: 9367048.821740005 },
      { precision: 'nearest', onRounded: (field) => rounded.push(field) },
    )
    expect(record.volume).toBe(300_000_000n)
    // 9367048.821740005 是 2026-11-06 OKX 现货分钟线真实出现过的成交量：×1e9 超过 2^53，默认无损模式装不下
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, high: 9367048.821740005 })).toThrow(NotRepresentableError)
    expect(rounded).toContain('high')
    expect(rounded).toContain('volume')
    // 完全没有转换损失的字段不报
    expect(rounded).not.toContain('open')
    // 不是有限数、成交量为负这类仍然装不下：nearest 只放宽「浮点往返」这一条
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, low: Number.NaN }, { precision: 'nearest' })).toThrow(
      NotRepresentableError,
    )
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, volume: -1 }, { precision: 'nearest' })).toThrow(/成交量/)
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, volume: 0.1 + 0.2 })).toThrow(NotRepresentableError)
  })

  it('比 1e-9 还细的价格装不下', () => {
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, low: 1.23e-10 })).toThrow(NotRepresentableError)
  })

  it('主动买入量换成 x_buy_volume 再逐位换回；超出 [0, 成交量] 的装不下', () => {
    const withBuy = { ...bar, buyVolume: 61728.5 }
    const record = barToOhlcv('ohlcv-1d', ID, withBuy)
    expect(record.x_buy_volume).toBe(61_728_500_000_000n)
    expect(ohlcvToBar(record)).toEqual(withBuy)
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, buyVolume: bar.volume + 1 })).toThrow(/主动买入量/)
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, buyVolume: -1 })).toThrow(NotRepresentableError)
    expect('x_buy_volume' in barToOhlcv('ohlcv-1d', ID, { ...bar, buyVolume: undefined })).toBe(false)
  })

  it('带标准没有的字段装不下', () => {
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, turnover: 5 } as never)).toThrow(/turnover/)
  })

  it('开盘时间没对齐周期装不下（OKX 的北京时间日线、A 股的半点小时线）', () => {
    expect(() => barToOhlcv('ohlcv-1d', ID, { ...bar, time: bar.time + 16 * 3_600_000 })).toThrow(/对齐/)
    expect(() => barToOhlcv('ohlcv-1h', ID, { ...bar, time: bar.time + 1_800_000 })).toThrow(/对齐/)
  })

  it('周期编号与 schema 互转；不是四个标准周期的没有 schema', () => {
    expect(ohlcvSchemaOfInterval('M1')).toBe('ohlcv-1m')
    expect(ohlcvSchemaOfInterval('M5')).toBeUndefined()
    expect(intervalOfOhlcvSchema('ohlcv-1h')).toBe('H1')
  })

  it('ref 换成标准品种 id', () => {
    expect(instrumentIdOfRef('600519@sse')).toBe('600519.XSHG')
    expect(instrumentIdOfRef('000001@szse')).toBe('000001.XSHE')
    expect(instrumentIdOfRef('BTCUSDT@binance')).toBe('BTCUSDT.BINANCE')
    expect(instrumentIdOfRef('BTCUSDT.P@binance')).toBe('BTCUSDT-PERP.BINANCE')
    expect(instrumentIdOfRef('BTC-USDT-SWAP@okx')).toBe('BTC-USDT-SWAP.OKX')
    expect(instrumentIdOfRef('SIM1USDT.P@sim')).toBe('SIM1USDT-PERP.SIM')
    for (const ref of ['600519@sse', 'BTCUSDT@binance', 'BTCUSDT.P@binance', 'BTC-USDT-SWAP@okx', 'SIM1USDT.P@sim'])
      expect(refOfInstrumentId(instrumentIdOfRef(ref)!)).toBe(ref) // 来回换不丢
    expect(refOfInstrumentId('X.NOPE')).toBeUndefined()
    expect(instrumentIdOfRef('AAPL@nasdaq')).toBeUndefined()
    expect(instrumentIdOfRef('nonsense')).toBeUndefined()
  })
})
