// SPDX-License-Identifier: AGPL-3.0-only
// 通达信记录的解码：日线的价格倍数与成交量单位、分钟线的日期时间编码；期望值都是照格式手算的。
import { describe, expect, it } from 'vite-plus/test'
import { decodeDay, decodeMinute, FormatError, layoutOf } from './format.ts'
import { dayRecord, minuteRecord } from './test-support.ts'

const layout = (venue: 'XSHG' | 'XSHE' | 'BJSE', code: string) => layoutOf(venue, code)!

describe('日线', () => {
  it('股票价格 ÷ 100、量原值就是股', () => {
    const bar = decodeDay(
      dayRecord(20241008, [168800, 170000, 167500, 169900], 1.5e8, 12345),
      0,
      layout('XSHG', '600519'),
      'x',
    )
    expect(bar).toEqual({ time: Date.UTC(2024, 9, 8), open: 1688, high: 1700, low: 1675, close: 1699, volume: 12345 })
  })

  it('沪市 ETF 价格 ÷ 1000、量原值是手（× 100 换成股）', () => {
    const bar = decodeDay(dayRecord(20241008, [3912, 3950, 3900, 3941], 1e7, 2500), 0, layout('XSHG', '510300'), 'x')
    expect(bar).toMatchObject({ open: 3.912, high: 3.95, low: 3.9, close: 3.941, volume: 250_000 })
  })

  it('深市 ETF 价格 ÷ 1000、量原值是股', () => {
    const bar = decodeDay(dayRecord(20241008, [2345, 2400, 2300, 2380], 1e7, 2500), 0, layout('XSHE', '159915'), 'x')
    expect(bar).toMatchObject({ open: 2.345, close: 2.38, volume: 2500 })
  })

  it('指数价格 ÷ 100、量原值是手', () => {
    const bar = decodeDay(
      dayRecord(20241008, [345678, 350000, 340000, 349999], 5e11, 4_000_000),
      0,
      layout('XSHG', '000001'),
      'x',
    )
    expect(bar).toMatchObject({ open: 3456.78, close: 3499.99, volume: 400_000_000 })
  })

  it('同一个 000001：沪是指数、深是平安银行，倍数各按各的', () => {
    expect(layoutOf('XSHG', '000001')).toEqual({ priceDivisor: 100, lots: true })
    expect(layoutOf('XSHE', '000001')).toEqual({ priceDivisor: 100, lots: false })
  })

  it('没认过的代码段不猜倍数', () => {
    expect(layoutOf('XSHG', '700000')).toBeNull()
    expect(layoutOf('XSHE', '900001')).toBeNull()
  })

  it('日期不成立（13 月、2 月 30 日）抛带位置的错，不读出一根乱柱', () => {
    for (const date of [20241308, 20240230, 0]) {
      expect(() =>
        decodeDay(dayRecord(date, [1, 1, 1, 1], 0, 0), 0, layout('XSHG', '600519'), 'sh600519.day#3'),
      ).toThrow(FormatError)
    }
    expect(() =>
      decodeDay(dayRecord(20241308, [1, 1, 1, 1], 0, 0), 0, layout('XSHG', '600519'), 'sh600519.day#3'),
    ).toThrow('sh600519.day#3')
  })
})

describe('分钟线', () => {
  it('日期 = (年 − 2004) × 2048 + 月 × 100 + 日，分钟数是结束时刻；开盘时间 = 结束 − 周期（北京时间，UTC+8）', () => {
    // 2024-10-08 09:35 结束的 5 分钟柱：09:30 开，北京 09:30 = UTC 01:30；日期码 20 × 2048 + 1008 = 41968，分钟数 575
    const record = minuteRecord('2024-10-08', '09:35', [12.34, 12.5, 12.3, 12.45], 123456, 7800)
    expect(record.readUInt16LE(0)).toBe(41968)
    expect(record.readUInt16LE(2)).toBe(575)
    expect(decodeMinute(record, 0, 5, 'x')).toEqual({
      time: Date.UTC(2024, 9, 8, 1, 30),
      open: 12.34,
      high: 12.5,
      low: 12.3,
      close: 12.45,
      volume: 7800,
    })
  })

  it('1 分钟：09:31 结束的那根从 09:30 开；收盘 15:00 结束的从 14:59 开', () => {
    const first = decodeMinute(minuteRecord('2024-10-08', '09:31', [1, 1, 1, 1], 0, 0), 0, 1, 'x')
    const last = decodeMinute(minuteRecord('2024-10-08', '15:00', [1, 1, 1, 1], 0, 0), 0, 1, 'x')
    expect(first.time).toBe(Date.UTC(2024, 9, 8, 1, 30))
    expect(last.time).toBe(Date.UTC(2024, 9, 8, 6, 59))
  })

  it('价格是 f32，读回去掉噪声：0.1 存成 f32 是 0.10000000149，读出来是 0.1', () => {
    const bar = decodeMinute(minuteRecord('2024-10-08', '09:31', [0.1, 0.1, 0.1, 3.912], 0, 0), 0, 1, 'x')
    expect(bar).toMatchObject({ open: 0.1, close: 3.912 })
  })

  it('分钟数超过一天抛错', () => {
    const record = minuteRecord('2024-10-08', '09:31', [1, 1, 1, 1], 0, 0)
    record.writeUInt16LE(1500, 2)
    expect(() => decodeMinute(record, 0, 1, 'x')).toThrow(FormatError)
  })
})
