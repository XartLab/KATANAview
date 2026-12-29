// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DailyEntry } from '../../connections/sources/daily-prepare'
import { isDailyMarket, summarizeDaily } from './daily-scope'

// 补日 K 只管 A 股（#2653 审查）：加密、模拟行情的品种既不标行也不进表下汇总。

describe('补日 K 的范围', () => {
  it('沪深京三所的股票、ETF、指数在范围里，别的市场不在', () => {
    expect(['600519.XSHG', '300750.XSHE', '920001.BJSE', '510300.XSHG'].every(isDailyMarket)).toBe(true)
    expect(['SIM3USDT.SIM', 'BTCUSDT.BINANCE', 'AAPL.XNAS'].some(isDailyMarket)).toBe(false)
  })
  it('非 A 股不计入汇总：即使它们的状态是待配置、待数据', () => {
    const entries: Record<string, DailyEntry> = {
      'SIM3USDT.SIM': { state: 'unsupported', reason: 'no_source' },
      'BTCUSDT.BINANCE': { state: 'no_data' },
      '600519.XSHG': { state: 'unsupported', reason: 'no_source' },
      '300750.XSHE': { state: 'preparing' },
      '000001.XSHE': { state: 'failed', reason: 'HTTP 429' },
      '601318.XSHG': { state: 'ready' },
    }
    const summary = summarizeDaily(Object.keys(entries), (ref) => entries[ref] ?? null)
    expect(summary).toEqual({
      preparing: ['300750.XSHE'],
      data: ['000001.XSHE'],
      config: ['600519.XSHG'],
      locked: { reason: '', refs: [] },
    })
  })
  it('仓库只读不算待配置：单列一组，带上原因', () => {
    for (const reason of ['read_only', 'no_hard_links', 'lock_failed'])
      expect(summarizeDaily(['600519.XSHG', '000001.XSHE'], () => ({ state: 'unsupported', reason }))).toEqual({
        preparing: [],
        data: [],
        config: [],
        locked: { reason, refs: ['600519.XSHG', '000001.XSHE'] },
      })
  })
  it('几只问到的原因不一样：给最要人动手的那个，跟自选的排列顺序无关', () => {
    const reasons: Record<string, string> = { '600519.XSHG': 'read_only', '000001.XSHE': 'no_hard_links' }
    for (const refs of [
      ['600519.XSHG', '000001.XSHE'],
      ['000001.XSHE', '600519.XSHG'],
    ])
      expect(summarizeDaily(refs, (ref) => ({ state: 'unsupported', reason: reasons[ref]! })).locked.reason).toBe(
        'no_hard_links',
      )
  })
})
