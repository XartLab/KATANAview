// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it, expect } from 'vite-plus/test'
import { OrderBook, type Trade } from '@katanaview/chart'
import { TradeTally, domRows } from '../kit/market/dom-model'
import { signalFields } from './dom-signal-fields'
import { DomSignals } from './dom-signals'

const defaults = Object.fromEntries(signalFields.map((f) => [f.key, f.default]))
const trade = (price: number, amount: number, side: Trade['side'] = 'buy', time = 1000): Trade => ({
  price,
  amount,
  side,
  time,
  id: String(price),
})
const ladder = (top = 101, count = 3, bid = 1) =>
  domRows({
    top,
    count,
    bids: new Map([[100, bid]]),
    asks: new Map([[101, 1]]),
    tick: 1,
    step: 1,
    units: 'base',
    tally: new TradeTally(1, 0),
  })
describe('DOM 盘口与逐笔信号', () => {
  it('累计净额包含屏外成交，价值区从全时段峰值往外扩展，只有两端的连续低量入选', () => {
    const s = new DomSignals()
    s.trades([trade(95, 4, 'sell'), trade(99, 9), trade(100, 2), trade(101, 6, 'sell'), trade(102, 2)])
    const opts = { ...defaults, singles: true }
    const result = s.rows(ladder(102, 8), opts, 1, 1, 2000)
    expect(result.get(99)).toMatchObject({ poc: true, session: 9, cvd: 5 })
    expect(result.get(95)?.single).toBe(true)
    expect(result.get(100)?.single).toBe(false)
    expect(result.get(102)?.single).toBe(true)
    expect(s.rows(ladder(101, 1), opts, 1, 1, 2000).get(101)?.cvd).toBe(1)
  })
  it('挂撤按窗口过期，估计补单扣除可见减少，整本删除和增量都计算', () => {
    const s = new DomSignals(),
      book = new OrderBook()
    book.apply({ snapshot: true, time: 1000, bids: [{ price: 100, amount: 5 }], asks: [{ price: 101, amount: 2 }] })
    s.depth(book, { snapshot: true, time: 2100, bids: [{ price: 100, amount: 1 }], asks: [] })
    s.trades([trade(100, 7, 'sell', 2200)])
    const opts = { ...defaults, reload: true, reloadUnit: 'native', reloadThreshold: 3 }
    const r = s.rows(ladder(), opts, 1, 1, 2400)
    expect(r.get(101)?.askChanges).toBe(-2)
    expect(r.get(100)).toMatchObject({ bidChanges: -4, label: '↻', recent: 7, recentSide: 'sell' })
    expect(s.rows(ladder(), { ...opts, reloadThreshold: 4 }, 1, 1, 2400).get(100)?.label).toBeUndefined()
    expect(s.rows(ladder(), opts, 1, 1, 7500).get(100)?.bidChanges).toBeUndefined()
    expect(s.rows(ladder(), opts, 1, 1, 7500).get(100)?.recent).toBeUndefined()
    expect(s.rows(ladder(), opts, 1, 1, 17500).get(100)?.label).toBeUndefined()
  })
  it('锚定保留原时段的影子分布，恢复后日切，未知方向不算买入', () => {
    const s = new DomSignals()
    s.trades([trade(100, 2), trade(100, 100, 'unknown')])
    const opts = { ...defaults, vapAnchor: 2000, sessionVapTotals: true }
    s.rows(ladder(), opts, 1, 1, 2000)
    s.trades([trade(100, 6, 'sell', 3000)])
    expect(s.rows(ladder(), opts, 1, 1, 3500).get(100)).toMatchObject({ session: 6, priorSession: 8, cvd: -6 })
    expect(s.total).toContain('6')
    expect(s.rows(ladder(), defaults, 1, 1, 4000).get(100)?.session).toBe(8)
    expect(s.rows(ladder(), defaults, 1, 1, 86400001).get(100)?.session).toBeUndefined()
    expect(s.total).toBe('')
  })
  it('对角失衡使用下一个卖价，原生数量与名义金额可独立选择', () => {
    const s = new DomSignals()
    s.trades([trade(99, 2, 'sell'), trade(100, 8), trade(100, 1, 'sell')])
    const opts = {
      ...defaults,
      imbalance: true,
      imbalanceFloor: 4,
      bigVol: true,
      bigVolUnit: 'notional',
      bigVolThreshold: 900,
    }
    expect(s.rows(ladder(), opts, 1, 1, 1000).get(100)?.label).toBe('▲◆')
    expect(s.rows(ladder(), { ...opts, imbalanceRatio: 5 }, 1, 1, 1000).get(100)?.label).toBe('◆')
    s.reset()
    expect(s.rows(ladder(), opts, 1, 1, 1200).get(100)?.label).toBeUndefined()
  })
  it('大额挂单只在同档从小变大时提示，滚进屏幕或改阈值不响', () => {
    const s = new DomSignals()
    const opts = { ...defaults, bigLot: true, bigLotThreshold: 300, bigLotSound: true }
    s.rows(ladder(), opts, 1, 1, 1100)
    expect(s.rows(ladder(101, 3, 4), opts, 1, 1, 1200).get(100)?.big).toBe(true)
    s.rows(ladder(105, 1), opts, 1, 1, 1300)
    s.rows(ladder(101, 3, 4), opts, 1, 1, 1400)
    expect(s.alarm).toBe(1)
  })
})
