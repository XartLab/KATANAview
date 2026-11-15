// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Instrument } from './instruments'
import { marketStatusOf } from './market-status'

// 时段的出处见 rules-cn.ts（深交所《交易规则（2026年修订）》2.3.2、3.3.1）；时刻一律注入，不读机器时钟。

const instrument = (patch: Partial<Instrument> & Pick<Instrument, 'symbol' | 'venue' | 'category'>): Instrument => ({
  ref: `${patch.symbol}.${patch.venue}`,
  code: patch.symbol,
  product: 'spot',
  base: patch.symbol,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  ...patch,
})

const MAOTAI = instrument({ symbol: '600519', venue: 'XSHG', category: 'stocks', board: 'main' })
const BTC = instrument({ symbol: 'BTCUSDT', venue: 'BINANCE', category: 'crypto', quote: 'USDT' })
const SIM = instrument({ symbol: 'SIM1USDT', venue: 'SIM', category: 'crypto', quote: 'USDT' })
/** 港交所目前没有规则表：不是 7×24、也没有时段，不知道开没开。 */
const HK = instrument({ symbol: '00700', venue: 'XHKG', category: 'stocks', quote: 'HKD' })

/** 北京时间的某一刻（2026-10-21 是周三，交易日；2026-10-24 是周六；2026-10-07 是国庆休市）。 */
const bj = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const status = (item: Instrument, date: string, clock: string) => marketStatusOf(item, bj(date, clock))

describe('marketStatusOf：A 股按交易所时段（北京时间）', () => {
  it('09:15–09:30 集合竞价，09:30 起开盘', () => {
    expect(status(MAOTAI, '2026-10-21', '09:15')).toBe('auction')
    expect(status(MAOTAI, '2026-10-21', '09:24')).toBe('auction')
    expect(status(MAOTAI, '2026-10-21', '09:29')).toBe('auction')
    expect(status(MAOTAI, '2026-10-21', '09:30')).toBe('open')
    expect(status(MAOTAI, '2026-10-21', '10:00')).toBe('open')
  })

  it('11:30–13:00 午休，13:00 再开盘', () => {
    expect(status(MAOTAI, '2026-10-21', '11:29')).toBe('open')
    expect(status(MAOTAI, '2026-10-21', '11:30')).toBe('break')
    expect(status(MAOTAI, '2026-10-21', '11:45')).toBe('break')
    expect(status(MAOTAI, '2026-10-21', '13:00')).toBe('open')
  })

  it('14:57 收盘集合竞价，15:05 盘后固定价格交易，收盘后与盘前休市', () => {
    expect(status(MAOTAI, '2026-10-21', '14:58')).toBe('auction')
    expect(status(MAOTAI, '2026-10-21', '15:02')).toBe('closed')
    expect(status(MAOTAI, '2026-10-21', '15:10')).toBe('post')
    expect(status(MAOTAI, '2026-10-21', '16:00')).toBe('closed')
    expect(status(MAOTAI, '2026-10-21', '09:00')).toBe('closed')
  })

  it('周末与节假日整天休市', () => {
    expect(status(MAOTAI, '2026-10-24', '10:00')).toBe('closed')
    expect(status(MAOTAI, '2026-10-25', '11:45')).toBe('closed')
    expect(status(MAOTAI, '2026-10-07', '10:00')).toBe('closed')
  })
})

describe('marketStatusOf：7×24 与不知道的', () => {
  it('加密货币与模拟市场一直开盘，周末、半夜也是', () => {
    for (const item of [BTC, SIM]) {
      expect(status(item, '2026-10-24', '03:00')).toBe('open')
      expect(status(item, '2026-10-21', '11:45')).toBe('open')
    }
  })

  it('交易所没有规则、又不是 7×24：null（不猜）', () => {
    expect(marketStatusOf(HK, bj('2026-10-21', '10:00'))).toBeNull()
  })
})
