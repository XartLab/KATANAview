// dom-history.test.ts —— Phase 2.1 有界环形历史（vitest environment=node，纯数据无 DOM）

import { describe, expect, it } from 'vitest'
import { DomHistory } from './dom-history'

describe('DomHistory 基本写入/读取', () => {
  it('pushLevel 按价位累积快照，latest 取最新', () => {
    const h = new DomHistory()
    h.pushLevel(100, 10, 5, 1)
    h.pushLevel(101, 8, 6, 2)
    h.pushLevel(100, 12, 4, 3)

    expect(h.latest(100)).toMatchObject({ price: 100, bid: 12, ask: 4, ts: 3 })
    expect(h.latest(101)).toMatchObject({ price: 101, bid: 8, ask: 6 })
    expect(h.latest(999)).toBeNull()
  })

  it('seq 全局单调递增（level 与 print 共享时钟）', () => {
    const h = new DomHistory()
    h.pushLevel(100, 1, 1)
    h.pushPrint(100, 2, 'buy')
    h.pushLevel(100, 3, 1)
    h.pushPrint(101, 2, 'sell')
    expect(h.stats().seq).toBe(4)
    const lv = h.level(100)!
    expect(lv[0].seq).toBe(0)
    expect(lv[1].seq).toBe(2)
  })
})

describe('DomHistory 有界性（铁律：无无界累积）', () => {
  it('level 环容量 = levelCapacity，写满逐出最旧', () => {
    const h = new DomHistory({ levelCapacity: 3 })
    h.pushLevel(100, 1, 1, 0)
    h.pushLevel(100, 2, 2, 1)
    h.pushLevel(100, 3, 3, 2)
    h.pushLevel(100, 4, 4, 3) // 逐出 ts=0
    const ring = h.level(100)!
    expect(ring.map((s) => s.bid)).toEqual([2, 3, 4])
    expect(h.level(100)!.length).toBe(3)
  })

  it('print 环容量 = printCapacity，写满逐出最旧', () => {
    const h = new DomHistory({ printCapacity: 3 })
    h.pushPrint(100, 1, 'buy')
    h.pushPrint(101, 2, 'buy')
    h.pushPrint(102, 3, 'sell')
    h.pushPrint(103, 4, 'buy') // 逐出第一条
    expect(h.printHistory().map((p) => p.price)).toEqual([101, 102, 103])
    expect(h.printHistory().length).toBe(3)
  })

  it('容量下限钳制（避免非法参数产生 0 容量环）', () => {
    const h = new DomHistory({ levelCapacity: 0, printCapacity: 0 })
    expect(h.stats().levels).toBe(0)
    h.pushLevel(100, 1, 1)
    h.pushLevel(100, 2, 2)
    h.pushPrint(100, 1, 'buy')
    expect(h.level(100)!.length).toBe(2) // Math.max(2,0)=2
    expect(h.printHistory().length).toBe(1)
  })
})

describe('DomHistory 遍历', () => {
  it('latestLevels 按 price 升序', () => {
    const h = new DomHistory()
    h.pushLevel(103, 1, 1)
    h.pushLevel(101, 1, 1)
    h.pushLevel(102, 1, 1)
    expect([...h.latestLevels().keys()]).toEqual([101, 102, 103])
  })

  it('recentPrints 返回最近 n 条（不足返回全量，n≤1 保底）', () => {
    const h = new DomHistory({ printCapacity: 100 })
    for (let i = 1; i <= 5; i++) h.pushPrint(i, 1, 'buy')
    expect(h.recentPrints(2).map((p) => p.price)).toEqual([4, 5])
    expect(h.recentPrints(99).length).toBe(5)
    expect(h.recentPrints(0).length).toBe(1)
  })

  it('clear 清空全部（切标的时）', () => {
    const h = new DomHistory()
    h.pushLevel(100, 1, 1)
    h.pushPrint(100, 1, 'buy')
    h.clear()
    expect(h.stats()).toEqual({ levels: 0, prints: 0, seq: 0 })
    expect(h.latest(100)).toBeNull()
    expect(h.printHistory()).toEqual([])
  })
})

describe('DomHistory 拷贝语义', () => {
  it('level()/printHistory() 返回副本，调用方改动不污染内部', () => {
    const h = new DomHistory()
    h.pushLevel(100, 1, 1)
    h.pushPrint(100, 1, 'buy')
    const ring = h.level(100)!
    const prints = h.printHistory()
    ring[0].bid = 999
    prints[0].size = 999
    expect(h.latest(100)!.bid).toBe(1)
    expect(h.printHistory()[0].size).toBe(1)
  })
})
