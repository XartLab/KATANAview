// SPDX-License-Identifier: AGPL-3.0-only
import type { Order, Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { canShort } from '../kit/order/can-short'
import { closeBlocked, fullCloseBlocked, noSellableNote, spotSellableOf } from './spot-sellable'

const STOCK = '605990.XSHG'
const NOW = Date.parse('2026-10-08T10:30:00+08:00')
const DAY = 24 * 3_600_000 // 国庆休市：往前 10 天才是节前的交易日
const account = { id: 'a1', source: 'paper', paper: { market: 'ashare' } } as never
const instrumentOf = () =>
  ({ ref: STOCK, venue: 'XSHG', category: 'stocks', board: 'main', product: 'spot' }) as unknown as Instrument
const buy = (qty: string, time: number) =>
  ({ accountId: 'a1', instrument: STOCK, side: 'buy', qty, time, kind: 'fill' }) as unknown as Trade
const sell = (qty: string) =>
  ({ accountId: 'a1', instrument: STOCK, side: 'sell', state: 'working', qty, filledQty: '0' }) as unknown as Order

const sellable = (fills: Trade[], liveOrders: Order[] = [], now = NOW) =>
  spotSellableOf({ account, instrument: STOCK, fills, liveOrders, instrumentOf, now })

describe('A 股模拟盘现在能卖几股', () => {
  const none = { qty: '0', blocked: 'none' }
  const t1 = { qty: '0', blocked: 't1' }
  const reserved = { qty: '0', blocked: 'reserved' }
  const can = (qty: string) => ({ qty, blocked: null })

  it('没有持仓是 0：不能卖空', () => {
    expect(sellable([])).toMatchObject(none)
    expect(sellable([buy('100', NOW - 10 * DAY), { ...buy('100', NOW - 9 * DAY), side: 'sell' }])).toMatchObject(none)
  })

  it('以前买的能卖，当天买的 T+1 锁着，挂着的卖单占掉一部分', () => {
    const fills = [buy('300', NOW - 10 * DAY), buy('100', NOW)]
    expect(sellable(fills)).toMatchObject(can('300'))
    expect(sellable(fills, [sell('200')])).toMatchObject(can('100'))
    expect(sellable([buy('100', NOW)])).toMatchObject(t1)
  })

  it('能卖的全被挂着的卖单占住：撤单就能卖，不说成没持仓或当天买的', () => {
    expect(sellable([buy('100', NOW - 10 * DAY)], [sell('100')])).toMatchObject(reserved)
    // 当天又买了一笔：撤单以后照样有能卖的
    expect(sellable([buy('100', NOW - 10 * DAY), buy('100', NOW)], [sell('100')])).toMatchObject(reserved)
  })

  it('品种目录认不得时一股都不给卖：今天买的锁了多少算不出', () => {
    const input = { account, instrument: STOCK, liveOrders: [], now: NOW, instrumentOf: () => undefined }
    const unknown = { qty: '0', blocked: 'unknown' }
    expect(spotSellableOf({ ...input, fills: [buy('100', NOW)] })).toMatchObject(unknown)
    expect(spotSellableOf({ ...input, fills: [buy('300', NOW - 10 * DAY)] })).toMatchObject(unknown)
  })

  it('全平卖的是整个持仓：有一股是今天买的就平不了，但入口留着给部分平仓；被挂单占住的能平', () => {
    const old = buy('100', NOW - 10 * DAY)
    const today = buy('100', NOW)
    for (const free of [sellable([old]), sellable([old], [sell('100')]), null]) {
      expect(closeBlocked(free)).toBeNull()
      expect(fullCloseBlocked(free)).toBeNull()
    }
    for (const mixed of [sellable([old, today]), sellable([old, today], [sell('100')])]) {
      expect(closeBlocked(mixed)).toBeNull()
      expect(fullCloseBlocked(mixed)).toContain('部分平仓')
    }
    expect(closeBlocked(sellable([today]))).toContain('下一个交易日')
  })

  it('按要成交的那一刻算：今天买的收盘卖不了，次日开盘能卖，挂着的卖单照样占', () => {
    const open = Date.parse('2026-10-09T09:30:00+08:00')
    expect(sellable([buy('100', NOW)], [], Date.parse('2026-10-08T15:00:00+08:00'))).toMatchObject(t1)
    expect(sellable([buy('100', NOW)], [], open)).toMatchObject(can('100'))
    expect(sellable([buy('100', NOW)], [sell('100')], open)).toMatchObject(reserved)
  })

  it('卖不了各说各的原因', () => {
    expect(noSellableNote('none')).toContain('不能卖空')
    expect(noSellableNote('none')).not.toContain('下一个交易日')
    expect(noSellableNote('t1')).toContain('下一个交易日')
    expect(noSellableNote('reserved')).toContain('撤单')
    expect(noSellableNote('reserved')).not.toContain('下一个交易日')
    expect(noSellableNote('unknown')).toContain('品种目录')
  })

  it('加密现货同样不能卖空，能卖的是持仓减挂着的卖单', () => {
    const coin = { id: 'a1', source: 'paper', paper: { market: 'crypto' } } as never
    const spot = () => ({ product: 'spot' }) as unknown as Instrument
    const input = { account: coin, instrument: STOCK, fills: [], instrumentOf: spot, now: NOW }
    expect(spotSellableOf({ ...input, liveOrders: [], held: null })).toMatchObject({ qty: '0', blocked: 'none' })
    expect(spotSellableOf({ ...input, liveOrders: [sell('0.4')], held: '1' })).toMatchObject({
      qty: '0.6',
      blocked: null,
    })
    // 现货挂了整仓止损或限价卖单
    expect(spotSellableOf({ ...input, liveOrders: [sell('1')], held: '1' })).toMatchObject({
      qty: '0',
      blocked: 'reserved',
    })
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
        now: NOW,
      }),
    ).toBeNull()
  })
})
