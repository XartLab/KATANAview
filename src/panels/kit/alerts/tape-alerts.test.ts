// SPDX-License-Identifier: AGPL-3.0-only
import '../../../i18n/test-locale'
import type { Quote, Trade } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import type { Layer } from '../types'
import { ALERT_REF, alertLabel, alertMatches, firstAlert, tapeAlerts, type TapeAlert } from './tape-alerts'
import { emptyMeter, meterAdd, meterStrength, mergeTrades, tapeRows, type TapeRow } from '../tape-model'

const quote = (bidSize: number, askSize: number): Quote => ({ bid: 100, bidSize, ask: 101, askSize })
const trade = (
  id: string,
  time: number,
  price: number,
  amount: number,
  side: Trade['side'],
  before?: Quote,
): Trade => ({ id, time, price, amount, side, before })
const alert = (patch: Partial<TapeAlert>): TapeAlert => ({
  id: 'a',
  mode: 'cumulative',
  min: 0,
  max: 0,
  color: '#fc0',
  row: true,
  sound: false,
  tone: 'mid',
  ...patch,
})
const layer = (id: string, params: Layer['params'], hidden = false): Layer => ({ id, ref: ALERT_REF, hidden, params })

describe('磁带的提醒', () => {
  // 一单拆成三笔（同一毫秒同方向）：1 + 2 + 3 = 6 个币；之后一笔主动卖 4 个币。
  const trades = mergeTrades(
    [],
    [
      trade('a', 1, 101, 1, 'buy', quote(5, 2)),
      trade('b', 1, 101, 2, 'buy', quote(5, 2)),
      trade('c', 1, 101, 3, 'buy', quote(5, 2)),
      trade('d', 2, 100, 4, 'sell', quote(7, 9)),
    ],
  )
  const orders = new Map<string, TapeRow>()
  tapeRows(trades, true, orders)
  const single = tapeRows(trades, false)
  const check = (patch: Partial<TapeAlert>, units: 'base' | 'usd' = 'base') =>
    single.map((row) => alertMatches(alert(patch), row, orders.get(row.id)!, units))

  it('六种看法：累计成交看那一单合成后的量；Bid / Ask 看主动卖 / 主动买的那一笔；买一 / 卖一 / 任一边看成交时的挂单量', () => {
    // single 最新的在前：d、c、b、a。
    expect(check({ mode: 'cumulative', min: 5 })).toEqual([false, true, true, true])
    expect(check({ mode: 'bid', min: 3 })).toEqual([true, false, false, false])
    expect(check({ mode: 'ask', min: 2 })).toEqual([false, true, true, false])
    expect(check({ mode: 'bestBid', min: 6 })).toEqual([true, false, false, false])
    expect(check({ mode: 'bestAsk', max: 3, min: 1 })).toEqual([false, true, true, true])
    expect(check({ mode: 'bestBidAsk', min: 8 })).toEqual([true, false, false, false])
  })

  it('量按数量单位：美元时看金额；挂单量一律按币', () => {
    expect(check({ mode: 'ask', min: 250 }, 'usd')).toEqual([false, true, false, false])
    expect(check({ mode: 'bestAsk', min: 2, max: 2 }, 'usd')).toEqual([false, true, true, true])
  })

  it('从图层取开着的提醒，参数缺的按默认；关掉的、最小最大都是 0 的不算', () => {
    const alerts = tapeAlerts([
      layer('x', { mode: 'ask', min: 2 }),
      layer('off', { min: 2 }, true),
      layer('empty', {}),
      { id: 'rsi', ref: 'rsi', hidden: false },
      layer('y', { mode: 'nope', max: 9, sound: true, tone: 'high', row: false, color: '#123456' }),
    ])
    expect(alerts.map((item) => item.id)).toEqual(['x', 'y'])
    expect(alerts[0]).toMatchObject({
      mode: 'ask',
      min: 2,
      max: 0,
      row: true,
      sound: false,
      tone: 'mid',
      color: '#ffc03a',
    })
    expect(alerts[1]).toMatchObject({
      mode: 'cumulative',
      max: 9,
      row: false,
      sound: true,
      tone: 'high',
      color: '#123456',
    })
  })

  it('底色只认 #rrggbb，别的按默认；最小比最大还大的不生效', () => {
    const alerts = tapeAlerts([
      layer('a', { min: 1, color: '' }),
      layer('b', { min: 1, color: 'red' }),
      layer('c', { min: 9, max: 2 }),
      layer('d', { min: 1, color: '#A0B1C2' }),
    ])
    expect(alerts.map((item) => [item.id, item.color])).toEqual([
      ['a', '#ffc03a'],
      ['b', '#ffc03a'],
      ['d', '#A0B1C2'],
    ])
    expect(alertLabel(layer('c', { min: 9, max: 2 }))).toBe('累计成交（最小比最大大）')
  })

  it('一行合好几条时取排在前面的那条', () => {
    const [d] = single
    expect(
      firstAlert(
        [
          alert({ id: 'p', mode: 'ask', min: 1 }),
          alert({ id: 'q', mode: 'bid', min: 1 }),
          alert({ id: 'r', mode: 'bid', min: 2 }),
        ],
        d,
        d,
        'base',
      )?.id,
    ).toBe('q')
    expect(firstAlert([alert({ mode: 'ask', min: 1 })], d, d, 'base')).toBeNull()
  })

  it('菜单里的说法', () => {
    expect(alertLabel(layer('x', { mode: 'ask', min: 2 }))).toBe('Ask（主动买） ≥ 2')
    expect(alertLabel(layer('x', { min: 2, max: 10 }))).toBe('累计成交 2–10')
    expect(alertLabel(layer('x', {}))).toBe('累计成交（没设量）')
  })
})

describe('买方强弱', () => {
  /** 成交按时间升序记进去，看 now 那一刻买的占比。 */
  const strength = (trades: Trade[], now: number, halfLife: number) => {
    const meter = emptyMeter()
    meterAdd(meter, trades, halfLife)
    return meterStrength(meter, now, halfLife)
  }

  it('主动买、主动卖按半衰期衰减，返回买的占比；方向不明的不算；没有成交是 null', () => {
    const now = 100_000
    // 一个半衰期前买 1（权重 0.5），刚刚卖 1（权重 1）：买占 1/3。
    expect(
      strength(
        [trade('b', now - 10_000, 100, 1, 'buy'), trade('s', now, 100, 1, 'sell'), trade('u', now, 100, 5, 'unknown')],
        now,
        10_000,
      ),
    ).toBeCloseTo(1 / 3)
    expect(strength([trade('b', now, 100, 2, 'buy')], now, 10_000)).toBe(1)
    expect(strength([], now, 10_000)).toBeNull()
    // 半衰期越短，旧的买单越不算数。
    const old = [trade('b', now - 10_000, 100, 1, 'buy'), trade('s', now, 100, 1, 'sell')]
    expect(strength(old, now, 2_000)!).toBeLessThan(strength(old, now, 10_000)!)
  })

  it('越往后看，同样的一买一卖越往一半靠不了（比例不随时间变）；新的成交接着衰减', () => {
    const meter = emptyMeter()
    meterAdd(meter, [trade('b', 0, 100, 1, 'buy'), trade('s', 10_000, 100, 1, 'sell')], 10_000)
    expect(meterStrength(meter, 10_000, 10_000)).toBeCloseTo(1 / 3)
    expect(meterStrength(meter, 50_000, 10_000)).toBeCloseTo(1 / 3)
    meterAdd(meter, [trade('b2', 60_000, 100, 1, 'buy')], 10_000)
    expect(meterStrength(meter, 60_000, 10_000)).toBeGreaterThan(0.9)
  })
})
