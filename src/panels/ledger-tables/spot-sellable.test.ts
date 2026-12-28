// SPDX-License-Identifier: AGPL-3.0-only
import type { Order, Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { canShort } from '../kit/order/can-short'
import { noSellableNote, spotSellableOf } from './spot-sellable'

const STOCK = '605990.XSHG'
const NOW = Date.parse('2026-10-08T10:30:00+08:00')
const DAY = 24 * 3_600_000 // 国庆休市：往前 10 天才是节前的交易日
const account = { id: 'a1', source: 'paper', paper: { market: 'ashare' } } as never
const instrumentOf = () =>
  ({ ref: STOCK, venue: 'XSHG', category: 'stocks', board: 'main', product: 'spot' }) as unknown as Instrument
const buy = (qty: string, time: number) =>
  ({ accountId: 'a1', instrument: STOCK, side: 'buy', qty, time, kind: 'fill' }) as unknown as Trade
const sell = (qty: string) =>
  ({ accountId: 'a1', instrument: STOCK, side: 'sell', qty, filledQty: '0' }) as unknown as Order

const sellable = (fills: Trade[], liveOrders: Order[] = [], held: string | null = null) =>
  spotSellableOf({ account, instrument: STOCK, fills, liveOrders, instrumentOf, held, now: NOW })

describe('A 股模拟盘现在能卖几股', () => {
  const none = { qty: '0', blocked: 'none' }
  const t1 = { qty: '0', blocked: 't1' }
  const reserved = { qty: '0', blocked: 'reserved' }
  const can = (qty: string) => ({ qty, blocked: null })

  it('没有持仓是 0：不能卖空', () => {
    expect(sellable([])).toEqual(none)
    expect(sellable([buy('100', NOW - 10 * DAY), { ...buy('100', NOW - 9 * DAY), side: 'sell' }])).toEqual(none)
  })

  it('以前买的能卖，当天买的 T+1 锁着，挂着的卖单占掉一部分', () => {
    const fills = [buy('300', NOW - 10 * DAY), buy('100', NOW)]
    expect(sellable(fills)).toEqual(can('300'))
    expect(sellable(fills, [sell('200')])).toEqual(can('100'))
    expect(sellable([buy('100', NOW)])).toEqual(t1)
  })

  it('能卖的全被挂着的卖单占住：撤单就能卖，不说成没持仓或当天买的', () => {
    expect(sellable([buy('100', NOW - 10 * DAY)], [sell('100')])).toEqual(reserved)
    // 当天又买了一笔：撤单以后照样有能卖的
    expect(sellable([buy('100', NOW - 10 * DAY), buy('100', NOW)], [sell('100')])).toEqual(reserved)
  })

  it('品种目录认不得时按持仓减挂着的卖单', () => {
    const input = { account, instrument: STOCK, fills: [], liveOrders: [sell('100')], now: NOW }
    const unknown = () => undefined
    expect(spotSellableOf({ ...input, held: '300', instrumentOf: unknown })).toEqual(can('200'))
    expect(spotSellableOf({ ...input, held: '100', instrumentOf: unknown })).toEqual(reserved)
    expect(spotSellableOf({ ...input, held: null, instrumentOf: unknown })).toEqual(none)
  })

  it('三种卖不了各说各的原因', () => {
    expect(noSellableNote('none')).toContain('不能卖空')
    expect(noSellableNote('none')).not.toContain('下一个交易日')
    expect(noSellableNote('t1')).toContain('下一个交易日')
    expect(noSellableNote('reserved')).toContain('撤单')
    expect(noSellableNote('reserved')).not.toContain('下一个交易日')
  })

  it('加密现货同样不能卖空，能卖的是持仓减挂着的卖单', () => {
    const coin = { id: 'a1', source: 'paper', paper: { market: 'crypto' } } as never
    const spot = () => ({ product: 'spot' }) as unknown as Instrument
    const input = { account: coin, instrument: STOCK, fills: [], instrumentOf: spot, now: NOW }
    expect(spotSellableOf({ ...input, liveOrders: [], held: null })).toEqual({ qty: '0', blocked: 'none' })
    expect(spotSellableOf({ ...input, liveOrders: [sell('0.4')], held: '1' })).toEqual({ qty: '0.6', blocked: null })
    // 现货挂了整仓止损或限价卖单
    expect(spotSellableOf({ ...input, liveOrders: [sell('1')], held: '1' })).toEqual({ qty: '0', blocked: 'reserved' })
  })

  it('能开空的不设限：合约、规格写了能做空的现货（借币）；别的账户也不设限', () => {
    expect(canShort('crypto', undefined, { product: 'perp' })).toBe(true)
    expect(canShort('crypto', { allowShort: true }, { product: 'spot' })).toBe(true)
    expect(canShort('crypto', { allowShort: false }, undefined)).toBe(false)
    expect(canShort('ashare', undefined, undefined)).toBe(false)
    const sim = { id: 'a1', source: 'sim' } as never
    expect(
      spotSellableOf({
        account: sim,
        instrument: STOCK,
        fills: [],
        liveOrders: [],
        instrumentOf,
        held: null,
        now: NOW,
      }),
    ).toBeNull()
  })
})
