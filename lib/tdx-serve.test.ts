import { describe, expect, it } from 'vitest'
import { mapTdxQuote } from './tdx-serve'

describe('mapTdxQuote', () => {
  it('maps a TDX serve quote (string numerics + market suffix) to LiveQuote', () => {
    const q = mapTdxQuote({
      code: '600519',
      name: '贵州茅台',
      market: 'sh',
      price: '1203.15',
      prevClose: '1194.45',
      open: '1186',
      high: '1215',
      low: '1180',
      volume: 30100,
      amount: '3603201536',
      bids: [{ price: '1202.03', volume: 2 }],
      asks: [{ price: '1203.38', volume: 1 }],
      ts: 1783308373665,
    })
    expect(q.symbol).toBe('600519.SS')
    expect(q.name).toBe('贵州茅台')
    expect(q.price).toBe(1203.15)
    expect(q.prevClose).toBe(1194.45)
    expect(q.volume).toBe(30100)
    expect(q.amount).toBe(3603201536)
    expect(q.bids).toEqual([[1202.03, 2]])
    expect(q.asks).toEqual([[1203.38, 1]])
    expect(q.ts).toBe(new Date(1783308373665).toISOString())
  })

  it('maps sz/bj markets to the right KATANAview suffix', () => {
    expect(mapTdxQuote({ code: '000001', name: '平安银行', market: 'sz', price: 10.4, prevClose: 10.29, open: 10.25, high: 10.5, low: 10.2, volume: 1 }).symbol).toBe('000001.SZ')
    expect(mapTdxQuote({ code: '830799', name: 'X', market: 'bj', price: 5, prevClose: 5, open: 5, high: 5, low: 5, volume: 1 }).symbol).toBe('830799.BJ')
  })

  it('drops zero/invalid depth levels', () => {
    const q = mapTdxQuote({
      code: '600519', name: 'X', market: 'sh', price: 1, prevClose: 1, open: 1, high: 1, low: 1, volume: 1,
      bids: [{ price: '1202.03', volume: 2 }, { price: '0', volume: 0 }],
      asks: [],
    })
    expect(q.bids).toEqual([[1202.03, 2]])
    expect(q.asks).toEqual([])
  })
})
