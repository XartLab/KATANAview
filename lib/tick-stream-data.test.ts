// tick-stream-data.test.ts —— Phase 2.2 数据层确定性单测
// 覆盖：微盘热图环形缓冲有界性（零无界累积）、addLevel 同价位合并、addBookLevels tick 对齐、
// computeVwap 加权平均、pushPrintsBounded 最新在前有界合并、clear/scale/normalize。

import { describe, expect, it } from 'vitest'
import type { TradePrint } from './orderflow-data'
import {
  MicroHeatmap,
  addBookLevels,
  computeVwap,
  pushPrintsBounded,
} from './tick-stream-data'

function print(id: number, price: number, size: number, side: 'buy' | 'sell' = 'buy'): TradePrint {
  return { id, time: '09:30:00', price, size, side }
}

describe('MicroHeatmap 环形有界性（零无界累积）', () => {
  it('push 超过容量后 size 恒 ≤ capacity，最旧列被逐出', () => {
    const heat = new MicroHeatmap(3)
    for (let i = 1; i <= 6; i++) heat.push(i * 1000, 100 + i)

    expect(heat.size).toBe(3)
    expect(heat.capacity).toBe(3)

    const s = heat.stats()
    expect(s.size).toBe(3)
    expect(s.capacity).toBe(3)
    expect(s.pushed).toBe(6)
    expect(s.evicted).toBe(3)
    // 不变式：pushed - evicted === size
    expect(s.pushed - s.evicted).toBe(heat.size)

    // 最旧幸存列是第 4 次 push 的列，最早的 3 列已被逐出
    expect(heat.at(0)!.ts).toBe(4 * 1000)
    expect(heat.newest()!.ts).toBe(6 * 1000)
  })

  it('capacity 为 1 时永远只保留最新一列', () => {
    const heat = new MicroHeatmap(1)
    heat.push(1, 100)
    heat.push(2, 101)
    expect(heat.size).toBe(1)
    expect(heat.newest()!.ts).toBe(2)
  })

  it('clear() 清空但 capacity 不变，stats 不变式保持', () => {
    const heat = new MicroHeatmap(3)
    heat.push(1, 100)
    heat.addLevel(100, 5, 0)
    heat.push(2, 101)
    heat.clear()
    expect(heat.size).toBe(0)
    expect(heat.newest()).toBeNull()
    expect(heat.capacity).toBe(3)
    const s = heat.stats()
    expect(s.pushed - s.evicted).toBe(0)
  })
})

describe('addLevel 同价位合并与物化视图', () => {
  it('同价位多次累加，rows 价格降序，bid/ask 合计正确', () => {
    const heat = new MicroHeatmap(5)
    heat.push(1000, 100)
    heat.addLevel(99.9, 5, 0)
    heat.addLevel(99.9, 3, 0)
    heat.addLevel(100.1, 0, 4)

    const col = heat.newest()!
    expect(col.lastPrice).toBe(100)
    expect(col.rows).toHaveLength(2)
    expect(col.rows[0]).toEqual({ price: 100.1, ask: 4, bid: 0 })
    expect(col.rows[1]).toEqual({ price: 99.9, bid: 8, ask: 0 })
    expect(col.bidTotal).toBe(8)
    expect(col.askTotal).toBe(4)
    expect(col.colMax).toBe(8)
  })

  it('未 push 时 addLevel 是 no-op', () => {
    const heat = new MicroHeatmap(5)
    heat.addLevel(100, 5, 0)
    expect(heat.size).toBe(0)
    expect(heat.newest()).toBeNull()
  })
})

describe('addBookLevels 档位对齐到 tick 网格', () => {
  it('把 99.9/99.91 对齐到 99.9 合并，跳过无效档', () => {
    const heat = new MicroHeatmap(5)
    heat.push(1000, 100)
    addBookLevels(heat, [[99.9, 5], [99.91, 7], [0, 100], [-1, 3], [100.2, NaN]], 'bid', 0.1)
    addBookLevels(heat, [[100.1, 3]], 'ask', 0.1)

    const col = heat.newest()!
    // 99.9 与 99.91 对齐到 99.9 合并 → 5+7=12
    expect(col.rows.find((r) => r.price === 99.9)?.bid).toBe(12)
    expect(col.rows.find((r) => r.price === 100.1)?.ask).toBe(3)
    // 无效档（0/负价/NaN 量）不产生行
    expect(col.rows.some((r) => r.price <= 0)).toBe(false)
    expect(col.rows).toHaveLength(2)
  })

  it('tick 非法时整体跳过（不抛）', () => {
    const heat = new MicroHeatmap(5)
    heat.push(1000, 100)
    expect(() => addBookLevels(heat, [[100, 5]], 'bid', 0)).not.toThrow()
    expect(heat.newest()!.rows).toEqual([])
  })
})

describe('computeVwap 纯函数', () => {
  it('空数组 → null', () => {
    expect(computeVwap([])).toBeNull()
  })

  it('单笔 → 该笔价格', () => {
    expect(computeVwap([print(1, 100, 1)])).toBe(100)
  })

  it('多笔按量加权平均', () => {
    expect(computeVwap([print(1, 100, 1), print(2, 110, 1)])).toBeCloseTo(105)
    // (100×2 + 110×3) / 5 = 106
    expect(computeVwap([print(1, 100, 2), print(2, 110, 3)])).toBeCloseTo(106)
  })

  it('无效行（非正价/量）跳过', () => {
    const badPrice: Pick<TradePrint, 'price' | 'size'> = { price: 0, size: 5 }
    const badSize: Pick<TradePrint, 'price' | 'size'> = { price: 100, size: -1 }
    expect(computeVwap([badPrice, print(3, 100, 1)])).toBe(100)
    expect(computeVwap([badSize, print(4, 100, 1)])).toBe(100)
  })
})

describe('pushPrintsBounded 最新在前有界合并', () => {
  it('lane 帧（时间序正序）并入后翻转成最新在前', () => {
    const p1 = print(1, 100, 1)
    const p2 = print(2, 101, 2)
    expect(pushPrintsBounded([], [p1, p2], 5)).toEqual([p2, p1])
  })

  it('超出 maxRows 从尾部丢最旧', () => {
    const p1 = print(1, 100, 1)
    const p2 = print(2, 101, 2)
    const p3 = print(3, 102, 3)
    expect(pushPrintsBounded([p1], [p2, p3], 2)).toEqual([p3, p2])
  })

  it('空 incoming 时按 maxRows 裁剪既有缓冲', () => {
    const p1 = print(1, 100, 1)
    const p2 = print(2, 101, 2)
    const p3 = print(3, 102, 3)
    expect(pushPrintsBounded([p3, p2, p1], [], 2)).toEqual([p3, p2])
  })

  it('返回新数组，不改入参', () => {
    const prev = [print(1, 100, 1)]
    const incoming = [print(2, 101, 2)]
    const next = pushPrintsBounded(prev, incoming, 5)
    expect(next).not.toBe(prev)
    expect(next).not.toBe(incoming)
    expect(prev).toEqual([print(1, 100, 1)])
  })
})

describe('MicroHeatmap scale/normalize', () => {
  it('max 模式取全窗峰值做分母，normalize 用 gamma 压缩', () => {
    const heat = new MicroHeatmap(4)
    heat.push(1, 100)
    heat.addLevel(100, 10, 0)
    heat.addLevel(101, 0, 20)
    const base = heat.scale('max')
    expect(base).toBe(20)
    expect(heat.normalize(20, base)).toBeCloseTo(1)
    expect(heat.normalize(10, base)).toBeCloseTo(Math.sqrt(0.5))
  })

  it('空缓冲 → scale 为 0，normalize 不抛', () => {
    const heat = new MicroHeatmap(4)
    expect(heat.scale('max')).toBe(0)
    expect(heat.normalize(5, 0)).toBe(0)
  })
})
