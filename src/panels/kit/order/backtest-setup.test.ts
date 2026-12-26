// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  BACKTEST_SETTING,
  BACKTEST_SETTING_LENGTH,
  backtestSetup,
  defaultSpan,
  latestSpan,
  MAX_SPAN_BARS,
  spanBars,
  spanKey,
  withSpan,
} from './backtest-setup'

const MINUTE = 60_000
const DAY = 86_400_000
const NOW = Date.parse('2026-12-26T08:16:25Z')
const BTC = 'BTCUSDT-PERP.OKX'

describe('回测区间', () => {
  it('头一次定的区间只收已收盘的 K 线：最后一根的收盘不晚于现在', () => {
    for (const [timeframe, ms] of [
      ['M1', MINUTE],
      ['H1', 60 * MINUTE],
      ['D', DAY],
    ] as const) {
      const span = defaultSpan(BTC, timeframe, NOW)
      const lastOpen = Math.floor(span.to / ms) * ms
      expect(lastOpen + ms).toBeLessThanOrEqual(NOW)
      // 再晚一根就还没收盘。
      expect(lastOpen + 2 * ms).toBeGreaterThan(NOW)
    }
    expect(defaultSpan(BTC, 'M1', NOW).days).toBe(3)
    expect(defaultSpan(BTC, 'H1', NOW).days).toBe(90)
    expect(defaultSpan(BTC, 'D', NOW).days).toBe(1095)
  })

  it('A 股一天四小时、一周五天，同样多的天数根数少，头一次能看更久', () => {
    expect(spanBars('300750.XSHE', 'M1', 7)).toBe(1200)
    expect(spanBars(BTC, 'M1', 7)).toBe(10_080)
    expect(defaultSpan('300750.XSHE', 'M1', NOW).days).toBeGreaterThan(defaultSpan(BTC, 'M1', NOW).days!)
    expect(spanBars(BTC, 'M1', 30)).toBeGreaterThan(MAX_SPAN_BARS)
  })

  it('更新到现在：长度不变，右边挪到最后一根收了盘的', () => {
    const span = { from: 100 * DAY, to: 110 * DAY, days: null }
    const next = latestSpan('H1', span, NOW)
    expect(next.to - next.from).toBe(10 * DAY)
    expect(next.to).toBe(NOW - 60 * MINUTE)
  })

  it('存进图表设置再读出来一样；写坏的当没设过；存太多丢最早的，不超过设置能存的长度', () => {
    const span = { from: 1.7e12, to: 1.71e12, days: 90 }
    let settings: Record<string, string> = {
      [BACKTEST_SETTING]: withSpan({}, spanKey(BTC, 'M1'), span),
    }
    expect(backtestSetup(settings).spans).toEqual({ 'BTCUSDT-PERP.OKX|M1': span })
    expect(backtestSetup({ [BACKTEST_SETTING]: '{"spans":{"a|M1":{"from":5,"to":1}}}' }).spans).toEqual({})
    expect(backtestSetup({ [BACKTEST_SETTING]: '{bad' }).spans).toEqual({})
    for (let index = 0; index < 100; index++)
      settings = { [BACKTEST_SETTING]: withSpan(settings, spanKey(`LONGNAME${index}USDT-PERP.OKX`, 'M15'), span) }
    expect(settings[BACKTEST_SETTING]!.length).toBeLessThan(BACKTEST_SETTING_LENGTH)
    expect(backtestSetup(settings).spans['LONGNAME99USDT-PERP.OKX|M15']).toEqual(span)
    expect(backtestSetup(settings).spans['BTCUSDT-PERP.OKX|M1']).toBeUndefined()
  })
})
