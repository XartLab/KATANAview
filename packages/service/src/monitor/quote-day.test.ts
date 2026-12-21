// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { quoteDay } from './quote-day.ts'

const beijing = (text: string) => quoteDay('600000.XSHG', Date.parse(`${text}:00+08:00`))

describe('行情属于哪个交易日', () => {
  it('沪深：连续竞价开始才是当天，之前是上一个交易日，集合竞价不判；周末、节假日算节前最后一个交易日', () => {
    expect(beijing('2026-12-21T15:30')).toEqual({ day: '2026-12-21', opened: true })
    expect(beijing('2026-12-22T00:30')).toEqual({ day: '2026-12-21', opened: false })
    expect(beijing('2026-12-22T09:20')).toBeNull()
    expect(beijing('2026-12-22T09:30')).toEqual({ day: '2026-12-22', opened: true })
    expect(beijing('2026-12-20T10:00')).toEqual({ day: '2026-12-18', opened: false })
    expect(beijing('2026-10-05T10:00')).toEqual({ day: '2026-09-30', opened: false })
  })

  it('没有交易时段的按交易所当地日期：美股晚上还是当天，不按 UTC 换日', () => {
    expect(quoteDay('AAPL.XNAS', Date.parse('2026-12-22T00:30:00Z'))).toEqual({ day: '2026-12-21', opened: null })
    expect(quoteDay('BTCUSDT.BINANCE', Date.parse('2026-12-22T00:30:00Z'))).toEqual({ day: '2026-12-22', opened: null })
  })
})
