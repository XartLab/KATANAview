// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { keepsOld } from './StockRail'

describe('股票栏换内容', () => {
  const held = { symbol: '000001.XSHE', date: '' }
  it('换股票时旧的留到新的到了', () => {
    const next = { symbol: '600000.XSHG', date: '' }
    expect(keepsOld(held, next, false)).toBe(true)
    expect(keepsOld(held, next, true)).toBe(false)
  })
  it('换日期不留旧数', () => {
    expect(keepsOld(held, { symbol: '600000.XSHG', date: '2026-12-30' }, false)).toBe(false)
    expect(keepsOld(held, { symbol: held.symbol, date: '2026-12-30' }, false)).toBe(false)
  })
})
