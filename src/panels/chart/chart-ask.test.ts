// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { chartAskText, volumeUnitOf, type ChartAskInput } from './chart-ask'

// 图表「问 Agent」的摘要文字（#786）：格式照票里的样例；数用原值，取不到的写「无」，不编。

const utc = (text: string) => Date.parse(`${text}Z`)
const BAR = { time: utc('2026-10-24T01:45'), open: 67210.5, high: 67380, low: 67150.2, close: 67322.1, volume: 182.4 }
const input = (patch: Partial<ChartAskInput> = {}): ChartAskInput => ({
  code: 'BTCUSDT',
  timeframe: '15m',
  bar: BAR,
  intervalMs: 15 * 60_000,
  dayBars: false,
  precision: 1,
  volumeUnit: 'BTC',
  visible: { from: utc('2026-10-23T10:00'), to: utc('2026-10-24T02:00') },
  zone: 'Asia/Shanghai',
  ...patch,
})

beforeAll(() => activateLocale('zh-CN'))
afterAll(() => activateLocale('zh-CN'))

describe('图表摘要', () => {
  it('选中的时间柱用数据源、完整合约、周期和 UTC 开盘时刻指认；没有柱不造引用', () => {
    const ref = { source: 'service:okx', symbol: 'BTCUSDT-PERP.OKX', period: 'M15' }
    expect(chartAskText(input(), ref)).toContain(`kref:bar/service%3Aokx/BTCUSDT-PERP.OKX/M15/${BAR.time}`)
    expect(chartAskText(input({ bar: null }), ref)).not.toContain('kref:bar/')
    expect(chartAskText(input({ intervalMs: null, timeframe: 'Range 100' }), ref)).not.toContain('kref:bar/')
  })

  it('票里的样例：开收时间带时区、开高低收量带单位、可见范围', () => {
    expect(chartAskText(input())).toBe(
      [
        '[图表] BTCUSDT 15m · 2026-10-24 09:45–10:00（UTC+8）',
        '开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 182.4 BTC',
        '可见范围：2026-10-23 18:00 – 2026-10-24 10:00',
      ].join('\n'),
    )
  })

  it('时区跟着给的时区走：UTC 写 UTC', () => {
    expect(chartAskText(input({ zone: 'utc' })).split('\n')[0]).toBe(
      '[图表] BTCUSDT 15m · 2026-10-24 01:45–02:00（UTC）',
    )
  })

  it('一根柱跨日：收盘时间带上日期', () => {
    const bar = { ...BAR, time: utc('2026-10-24T15:45') }
    expect(chartAskText(input({ bar })).split('\n')[0]).toBe(
      '[图表] BTCUSDT 15m · 2026-10-24 23:45–2026-10-25 00:00（UTC+8）',
    )
  })

  it('不是整分钟的周期写到秒', () => {
    const bar = { ...BAR, time: utc('2026-10-24T01:45:30') }
    expect(chartAskText(input({ bar, intervalMs: 15_000, timeframe: '15s' })).split('\n')[0]).toBe(
      '[图表] BTCUSDT 15s · 2026-10-24 09:45:30–09:45:45（UTC+8）',
    )
  })

  it('日线以上只写日期，按 UTC（柱的时间戳是交易日的 UTC 0 点），不跟显示时区', () => {
    const bar = { ...BAR, time: utc('2026-10-24T00:00') }
    const text = chartAskText(
      input({ bar, intervalMs: 86_400_000, timeframe: '1D', visible: { from: utc('2026-09-01T00:00'), to: bar.time } }),
    )
    expect(text.split('\n')[0]).toBe('[图表] BTCUSDT 1D · 2026-10-24（UTC）')
    expect(text.split('\n')[2]).toBe('可见范围：2026-09-01 – 2026-10-24')
    // 月线没有定长，由 dayBars 说明
    expect(chartAskText(input({ bar, intervalMs: null, dayBars: true, timeframe: '1M' })).split('\n')[0]).toContain(
      '2026-10-24（UTC）',
    )
  })

  it('非时间柱不知道哪一刻收：只写开盘，带到秒', () => {
    const bar = { ...BAR, time: utc('2026-10-24T01:45:12') }
    expect(chartAskText(input({ bar, intervalMs: null, timeframe: 'Range 100' })).split('\n')[0]).toBe(
      '[图表] BTCUSDT Range 100 · 2026-10-24 09:45:12 开（UTC+8）',
    )
  })

  it('没有这根柱：时间、开高低收量都写「无」，可见范围照写', () => {
    expect(chartAskText(input({ bar: null }))).toBe(
      [
        '[图表] BTCUSDT 15m · 无',
        '开 无 高 无 低 无 收 无 量 无',
        '可见范围：2026-10-23 18:00 – 2026-10-24 10:00',
      ].join('\n'),
    )
  })

  it('量的单位取不到：写「单位无」，不猜；量不是数：写「无」', () => {
    expect(chartAskText(input({ volumeUnit: null })).split('\n')[1]).toBe(
      '开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 182.4（单位无）',
    )
    expect(chartAskText(input({ bar: { ...BAR, volume: Number.NaN } })).split('\n')[1]).toBe(
      '开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 无',
    )
  })

  it('价格精度不知道：价格原样写', () => {
    const text = chartAskText(input({ precision: null }))
    expect(text.split('\n')[1]).toBe('开 67210.5 高 67380 低 67150.2 收 67322.1 量 182.4 BTC')
  })

  it('量照图例的写法（缩写与位数），不写一长串小数', () => {
    const line = (volume: number) => chartAskText(input({ bar: { ...BAR, volume } })).split('\n')[1]
    expect(line(583.246534089)).toBe('开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 583.2 BTC')
    expect(line(0.0391234)).toBe('开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 0.039 BTC')
    expect(line(12345.6)).toBe('开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 12.35K BTC')
    expect(line(2_500_000)).toBe('开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 2.50M BTC')
  })

  it('品种、周期、可见范围取不到：都写「无」', () => {
    expect(chartAskText(input({ code: null, timeframe: null, visible: null }))).toBe(
      [
        '[图表] 无 无 · 2026-10-24 09:45–10:00（UTC+8）',
        '开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 182.4 BTC',
        '可见范围：无',
      ].join('\n'),
    )
  })
})

describe('量的单位', () => {
  const crypto = { category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' }
  it('稳定币计价的加密现货与永续写基础币', () => {
    expect(volumeUnitOf(crypto)).toBe('BTC')
    expect(volumeUnitOf({ ...crypto, product: 'spot', quote: 'USDC' })).toBe('BTC')
  })

  it('期货、期权、美元计价（可能是张数）、非加密、没认出品种：不猜，是 null', () => {
    expect(volumeUnitOf({ ...crypto, product: 'future' })).toBeNull()
    expect(volumeUnitOf({ ...crypto, product: 'option' })).toBeNull()
    expect(volumeUnitOf({ ...crypto, quote: 'USD' })).toBeNull()
    expect(volumeUnitOf({ ...crypto, category: 'stocks' })).toBeNull()
    expect(volumeUnitOf(null)).toBeNull()
  })
})
