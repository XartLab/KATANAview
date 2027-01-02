// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { formatPaperTodayPnl, paperOpenPositions } from './paper-instances-model'

describe('formatPaperTodayPnl', () => {
  it('returns em-dash for null and 2 decimals for regular values', () => {
    expect(formatPaperTodayPnl(null)).toBe('—')
    expect(formatPaperTodayPnl('0')).toBe('0.00')
    expect(formatPaperTodayPnl('-0.021375')).toBe('-0.02')
    expect(formatPaperTodayPnl('-0.3')).toBe('-0.30')
    expect(formatPaperTodayPnl('12.5')).toBe('12.50')
  })

  it('preserves precision for tiny non-zero fees so they do not collapse to 0.00', () => {
    expect(formatPaperTodayPnl('-0.0035')).toBe('-0.0035')
    expect(formatPaperTodayPnl('0.00042')).toBe('0.00042')
  })
})

describe('paperOpenPositions', () => {
  it('matches only non-zero positions for the instance account and instrument', () => {
    const held = paperOpenPositions(
      [
        { accountId: 'acc-1', instrument: 'BTCUSDT-PERP.OKX', leg: 'net', qty: '-0.05' },
        { accountId: 'acc-1', instrument: 'BTCUSDT-PERP.OKX', leg: 'long', qty: '0.1' },
        { accountId: 'acc-1', instrument: 'BTCUSDT-PERP.OKX', leg: 'net', qty: '0' },
        { accountId: 'acc-2', instrument: 'BTCUSDT-PERP.OKX', leg: 'net', qty: '1' },
        { accountId: 'acc-1', instrument: 'ETHUSDT-PERP.OKX', leg: 'net', qty: '2' },
      ],
      'acc-1',
      'BTCUSDT-PERP.OKX',
    )
    expect(held).toEqual([
      { side: 'short', qty: '0.05' },
      { side: 'long', qty: '0.1' },
    ])
  })
})
