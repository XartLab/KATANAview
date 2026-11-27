// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Instrument } from '@katanaview/market/instruments'
import { ashareRun } from './ashare-constraints'

const stock = (venue: string, symbol: string): Instrument =>
  ({ symbol, venue, name: symbol, kind: 'stock', tickSize: 0.01 }) as unknown as Instrument

const TIME = Date.UTC(2026, 5, 1, 2, 0, 0)

describe('图上策略的 A 股约束', () => {
  it('A 股品种按规则表与模拟盘默认费率给出约束', () => {
    const { request, constraints } = ashareRun({ ...stock('XSHE', '000001'), board: 'main' }, TIME, true, false)
    expect(request).toMatchObject({ settlement: 'T+1', priceLimitPercent: 10, lot: { min: 100, step: 100 } })
    expect(request?.fees).toEqual({
      commissionRate: 0.00025,
      commissionMin: 5,
      stampRate: 0.0005,
      transferRate: 0.00001,
    })
    expect(constraints).toMatchObject({ kind: 'applied', settlement: 'T+1', adjusted: false })
  })

  it('科创板按板块分层：涨跌幅 20%、起买 200 股', () => {
    const { request } = ashareRun({ ...stock('XSHG', '688001'), board: 'star' }, TIME, true, false)
    expect(request).toMatchObject({ priceLimitPercent: 20, lot: { min: 200, step: 1 } })
  })

  it('用户关了开关：不带约束，写明是用户关的', () => {
    const result = ashareRun({ ...stock('XSHE', '000001'), board: 'main' }, TIME, false, false)
    expect(result.request).toBeNull()
    expect(result.constraints).toEqual({ kind: 'off', reason: 'user' })
  })

  it('不是 A 股的品种没有约束', () => {
    expect(ashareRun(stock('BINA', 'BTCUSDT'), TIME, true, false).constraints).toEqual({
      kind: 'off',
      reason: 'not-ashare',
    })
    expect(ashareRun(null, TIME, true, false).request).toBeNull()
  })

  it('图上是复权价时在报告里标出', () => {
    const { constraints } = ashareRun({ ...stock('XSHE', '000001'), board: 'main' }, TIME, true, true)
    expect(constraints).toMatchObject({ adjusted: true })
  })
})
