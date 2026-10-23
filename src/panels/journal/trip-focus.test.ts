// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { PanelAction } from '../kit/types'
import { showTripOnChart, tripShowRange } from './trip-focus'

beforeAll(() => activateLocale('zh-CN'))

const trip = { id: 'a1|BTC|net|t:f1', instrument: 'binance:BTCUSDT', openTime: 1_000, closeTime: 5_000 }

function ctxOf(group: 'A' | null, symbol: string | null, fail?: PanelAction['type']) {
  const sent: PanelAction[] = []
  return {
    sent,
    ctx: {
      instance: { group, symbol },
      dispatch: (action: PanelAction) => {
        sent.push(action)
        return action.type === fail ? { ok: false as const, message: '没有这个品种' } : { ok: true as const }
      },
    } as never,
  }
}

describe('在图上看', () => {
  it('看的是开仓到平仓；进行中的右边到现在', () => {
    expect(tripShowRange(trip, 9_000)).toEqual({ symbol: 'binance:BTCUSDT', from: 1_000, to: 5_000 })
    expect(tripShowRange({ ...trip, closeTime: null }, 9_000).to).toBe(9_000)
    // 时钟比开仓还早（本机时间不准）也不倒着给
    expect(tripShowRange({ ...trip, closeTime: null }, 500).to).toBe(1_000)
  })

  it('先换联动组里图的品种，再摆可见范围', () => {
    const { ctx, sent } = ctxOf('A', 'binance:ETHUSDT')
    expect(showTripOnChart(ctx, trip, 9_000)).toEqual({ ok: true })
    expect(sent).toEqual([
      { type: 'symbol', symbol: 'binance:BTCUSDT' },
      { type: 'showRange', symbol: 'binance:BTCUSDT', from: 1_000, to: 5_000, trip: 'a1|BTC|net|t:f1' },
    ])
  })

  it('已经是这个品种就不再换', () => {
    const { ctx, sent } = ctxOf('A', 'binance:BTCUSDT')
    showTripOnChart(ctx, trip, 9_000)
    expect(sent.map((action) => action.type)).toEqual(['showRange'])
  })

  it('没进联动组：什么也不发，说清要先联动', () => {
    const { ctx, sent } = ctxOf(null, null)
    const result = showTripOnChart(ctx, trip, 9_000)
    expect(sent).toEqual([])
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.message).toContain('先联动')
  })

  it('换品种没成（没连这个品种的数据源）：带着原因返回，不摆范围', () => {
    const { ctx, sent } = ctxOf('A', null, 'symbol')
    expect(showTripOnChart(ctx, trip, 9_000)).toEqual({ ok: false, message: '没有这个品种' })
    expect(sent.map((action) => action.type)).toEqual(['symbol'])
  })
})
