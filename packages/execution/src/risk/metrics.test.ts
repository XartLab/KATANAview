// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type JournalRow,
  type Account,
  type Trade,
  type BookLeaf,
  utcClock,
  dec,
} from '@katanaview/ledger'
import * as metrics from './metrics.ts'
import { consecutiveLosses, dayWindow, exposureOf, openingOrderIds, topShare } from './metrics.ts'

// 各项当前值，期望值都是手算的。时钟用 UTC，日界线 2026-10-01 00:00 到 2026-10-02 00:00。

const DAY = Date.UTC(2026, 9, 1)
const H = 3600_000
const window = dayWindow(utcClock, DAY + 5 * H)

const account = { id: 'a', currency: 'USDT' } as Account
const row = (closeId: string, pnl: string, hours: number, extra: Partial<JournalRow> = {}): JournalRow =>
  ({
    key: `${closeId}-${pnl}`,
    accountId: 'a',
    instrument: 'P',
    closeId,
    closeTime: DAY + hours * H,
    pnl,
    pnlCurrency: 'USDT',
    fees: [],
    flags: [],
    ...extra,
  }) as JournalRow

describe('dayWindow', () => {
  it('按时钟的日历：UTC 0 点到次日 0 点；跨日换 key', () => {
    expect(window).toEqual({ key: '2026-10-01', start: DAY, end: DAY + 24 * H })
    expect(dayWindow(utcClock, DAY + 24 * H).key).toBe('2026-10-02')
    expect(dayWindow(utcClock, DAY + 24 * H - 1).key).toBe('2026-10-01')
  })
})

describe('dailyPnl 已移除并收口到 @katanaview/ledger（#3755）', () => {
  it('metrics.ts 不再导出旧版 dailyPnl', () => {
    expect('dailyPnl' in metrics).toBe(false)
  })
})

describe('consecutiveLosses：今日末尾连续亏损的平仓笔数', () => {
  const run = (nets: string[], threshold = '0') =>
    consecutiveLosses(
      nets.map((net, index) => row(`c${index}`, net, index + 1)),
      account,
      window,
      dec(threshold),
    )

  it('盈利断开：亏 亏 盈 亏 亏 亏 → 3', () => {
    expect(run(['-1', '-1', '5', '-1', '-1', '-1'])).toBe(3)
  })
  it('平局断开', () => {
    expect(run(['-1', '0', '-1'])).toBe(1)
  })
  it('亏损要达到阈值才算一次亏，小亏断开：阈值 10，亏 20、亏 5、亏 30 → 1', () => {
    expect(run(['-20', '-5', '-30'], '10')).toBe(1)
    expect(run(['-20', '-10', '-30'], '10')).toBe(3)
  })
  it('一次平仓吃了几个开仓批次（几行）算一笔，净额合起来判：同一笔平仓两行 −3、+1 → 净 −2 算一次亏', () => {
    const rows = [row('c1', '-3', 1), row('c1', '1', 1, { key: 'k2' }), row('c2', '-1', 2)]
    expect(consecutiveLosses(rows, account, window, dec('0'))).toBe(2)
  })
  it('昨天的不算', () => {
    expect(consecutiveLosses([row('c1', '-1', -2), row('c2', '-1', -1)], account, window, dec('0'))).toBe(0)
  })
})

describe('openingOrderIds：今日开仓成交的委托', () => {
  const fill = (
    id: string,
    side: 'buy' | 'sell',
    qty: string,
    hours: number,
    orderId: string | null,
    kind: Trade['kind'] = 'fill',
  ) =>
    ({
      id,
      accountId: 'a',
      instrument: 'P',
      kind,
      side,
      qty,
      price: '100',
      time: DAY + hours * H,
      seq: 0,
      orderId,
    }) as Trade

  it('开仓算，平仓不算；反手那一张里超出仓位的部分算开仓', () => {
    const trades = [
      fill('t1', 'buy', '10', 1, 'o1'), // 开
      fill('t2', 'sell', '4', 2, 'o2'), // 减
      fill('t3', 'sell', '10', 3, 'o3'), // 平掉 6 再反向开 4 → 开仓
      fill('t4', 'buy', '4', 4, 'o4'), // 平空，不算
    ]
    expect([...openingOrderIds(trades, account, window)].sort()).toEqual(['o1', 'o3'])
  })
  it('昨天开的仓今天平，不算今天的开仓；期初仓位不是委托', () => {
    const trades = [fill('t0', 'buy', '5', -3, null, 'opening'), fill('t1', 'sell', '5', 1, 'o1')]
    expect([...openingOrderIds(trades, account, window)]).toEqual([])
  })
  it('同一张委托分几笔成交只算一张；没有委托号用成交号', () => {
    const trades = [fill('t1', 'buy', '1', 1, 'o1'), fill('t2', 'buy', '1', 2, 'o1'), fill('t3', 'buy', '1', 3, null)]
    expect([...openingOrderIds(trades, account, window)].sort()).toEqual(['o1', 't3'])
  })
})

describe('exposureOf 与 topShare', () => {
  const leaf = (instrument: string, mv: string | null, currency = 'USDT', held = true): BookLeaf =>
    ({ account: { id: 'a' }, instrument, mv, currency, held }) as BookLeaf

  it('市值取绝对值相加（多空都算敞口）；没有行情的、别的币种的不算，数出来', () => {
    const exposure = exposureOf([leaf('A', '600'), leaf('B', '-400'), leaf('C', null), leaf('D', '9', 'BTC')], account)
    expect(exposure.gross.toFixed()).toBe('1000')
    expect(exposure).toMatchObject({ unpriced: 1, otherCurrency: 1 })
  })
  it('Top-1：600 / 1000 = 0.6；只有一个品种不适用', () => {
    expect(topShare(exposureOf([leaf('A', '600'), leaf('B', '-400')], account))).toEqual({
      instrument: 'A',
      share: 0.6,
    })
    expect(topShare(exposureOf([leaf('A', '600')], account))).toBeNull()
    expect(topShare(exposureOf([], account))).toBeNull()
  })
  it('对冲账户同一品种两条腿的敞口相加', () => {
    const exposure = exposureOf([leaf('A', '300'), leaf('A', '-200'), leaf('B', '100')], account)
    expect(exposure.byInstrument.get('A')!.toFixed()).toBe('500')
    expect(topShare(exposure)).toEqual({ instrument: 'A', share: 500 / 600 })
  })
  it('只有在途、没有仓位的叶行（held 是 false）不算仓位敞口', () => {
    expect(exposureOf([leaf('A', null, 'USDT', false)], account).gross.toFixed()).toBe('0')
  })
})
