// heatmap-ring-buffer.test.ts —— 热力图通用件（自 lib/ 迁入 @katana/ofc）的单元回归。
//
// 对应 issue #14 验收标准与迁移前后一致的行为铁律：
//   1. 列数封顶可证：固定容量环形缓冲，push 永不扩容 → stats().size ≤ capacity 恒真。
//   2. 热路径零分配稳态：写满一圈后逐出列回收复用（Map.clear + 对象池），
//      stats().recycledColumns 递增且稳态分配数为 0（用对象同一性断言，不数内存）。
//   3. 自适应强度：归一化基准是滚动窗口"每列峰值"的分位数，单面大墙不污染其余列。
//
// 引擎热力层（engine.render.test.ts）负责 2D 回退/walls/色系/adaptive 的渲染冒烟，
// 本文件只测数据结构与归一化数学，不碰 Canvas/GPU。

import { describe, expect, it } from 'vitest'
import { HeatmapRingBuffer, IntensityScaler, addLevel, intensityToAlpha, type HeatColumn } from './heatmap-ring-buffer'

/* ---------- 环形缓冲 ---------- */

describe('HeatmapRingBuffer', () => {
  it('容量封顶可证：push 超过 capacity 后 size 恒 ≤ capacity，且无界累积不可能', () => {
    const buf = new HeatmapRingBuffer(4)
    for (let i = 0; i < 40; i++) buf.push(1000 + i, 100)
    const s = buf.stats()
    expect(s.size).toBe(4)
    expect(s.pushed).toBe(40)
    expect(s.evicted).toBe(36)
    expect(s.pushed - s.evicted).toBe(s.size) // 生命周期不变式
  })

  it('零分配稳态：写满一圈后逐出列整列回收复用（列对象同一性稳定，Map/HeatLevel 不新建）', () => {
    const buf = new HeatmapRingBuffer(8)
    // 第一圈：全新建
    const first = new Map<number, HeatColumn>()
    for (let i = 0; i < 8; i++) {
      const col = buf.push(1000 + i, 100)
      first.set(col.ts, col)
      addLevel(col, 1, 5, 0)
    }
    expect(buf.stats().recycledColumns).toBe(0)
    const held = first.get(1000)! // 第一圈最旧列对象引用

    // 第二圈开始回收：push 返回的列对象应与被逐出的旧列是同一个
    const col8 = buf.push(2000, 100)
    expect(buf.stats().recycledColumns).toBe(1)
    // 被逐出的 1000 列对象被复用：push 返回的就是它（内容被重置）
    expect(col8).toBe(held)
    expect(col8.levels.size).toBe(0) // 旧档位清空
    expect(col8.n).toBe(0) // 计数清零（引擎按 bar 累积会重新递增）
  })

  it('遍历语义：forEach/at 恒为最旧 → 最新，逻辑下标 0=最旧', () => {
    const buf = new HeatmapRingBuffer(6)
    buf.push(1, 100)
    buf.push(2, 100)
    buf.push(3, 100)
    const times: string[] = []
    buf.forEach((c, i) => times.push([c.ts, i].join(':')))
    expect(times).toEqual(['1:0', '2:1', '3:2'])
    expect(buf.at(0)!.ts).toBe(1)
    expect(buf.at(2)!.ts).toBe(3)
    expect(buf.at(3)).toBeNull()
    expect(buf.newest()!.ts).toBe(3)
  })

  it('setCapacity：缩容保留最新 N 列、扩容全量保留，且维持 pushed-evicted===size', () => {
    const buf = new HeatmapRingBuffer(4)
    for (let i = 0; i < 6; i++) buf.push(100 + i, 100) // 现留 102,103,104,105
    buf.setCapacity(2)
    expect(buf.size).toBe(2)
    expect(buf.at(0)!.ts).toBe(104)
    expect(buf.at(1)!.ts).toBe(105)
    expect(buf.stats().pushed - buf.stats().evicted).toBe(buf.size)

    buf.setCapacity(8)
    expect(buf.size).toBe(2)
    expect(buf.at(0)!.ts).toBe(104)
    expect(buf.at(1)!.ts).toBe(105)
    expect(buf.capacity).toBe(8)
  })

  it('clear：清空全部列，生命周期计数同步归位（pushed-evicted===size=0）', () => {
    const buf = new HeatmapRingBuffer(4)
    for (let i = 0; i < 10; i++) buf.push(100 + i, 100)
    buf.clear()
    expect(buf.size).toBe(0)
    const s = buf.stats()
    expect(s.pushed - s.evicted).toBe(0)
  })
})

describe('addLevel', () => {
  it('同价位累加合并，colMax 增量维护为 max(bid, ask)', () => {
    const buf = new HeatmapRingBuffer(4)
    const col = buf.push(1, 100)
    addLevel(col, 5, 3, 2) // max=3
    expect(col.levels.get(5)).toEqual({ bid: 3, ask: 2 })
    expect(col.colMax).toBe(3)
    addLevel(col, 5, 1, 8) // 累加 → {bid:4, ask:10}, max=10
    expect(col.levels.get(5)).toEqual({ bid: 4, ask: 10 })
    expect(col.colMax).toBe(10)
  })
})

/* ---------- 自适应强度归一化 ---------- */

describe('IntensityScaler', () => {
  function filled(colMaxes: number[], capacity = 64): HeatmapRingBuffer {
    const buf = new HeatmapRingBuffer(Math.max(capacity, colMaxes.length))
    for (const m of colMaxes) {
      const col = buf.push(1000 + colMaxes.length, 100)
      col.colMax = m
    }
    return buf
  }

  it('max 模式：归一化基准 = 全窗口 colMax 最大值', () => {
    const buf = filled([3, 1, 2, 9, 4])
    expect(new IntensityScaler(8).scale(buf, 'max')).toBe(9)
  })

  it('adaptive p99：单面大墙不污染其余列（基准 ≈ 普通列峰值而非大墙）', () => {
    // 100 列峰值 10，混入 1 列 1000：p99 应落在 10，而不是 1000
    const buf = filled([...Array.from({ length: 100 }, () => 10), 1000], 128)
    const base = new IntensityScaler(128).scale(buf, 'adaptive', 0.99)
    expect(base).toBe(10)
    // max 模式对照：同样的窗口被大墙顶满
    expect(new IntensityScaler(128).scale(buf, 'max')).toBe(1000)
  })

  it('边界语义：空 buffer / 全零挂单 → 0；单列 → 该列峰值', () => {
    const s = new IntensityScaler(16)
    expect(s.scale(new HeatmapRingBuffer(8), 'adaptive')).toBe(0)
    expect(s.scale(filled([0, 0, 0]), 'max')).toBe(0)
    expect(s.scale(filled([7]), 'adaptive')).toBe(7)
  })

  it('分位数落在 0 而窗口仍有非零峰值（极稀疏）→ 退化为最大值，避免除零拉满', () => {
    // 50 列全 0 + 1 列 42：p99 指向的排序位置是 0 → 退化到 42
    const buf = filled([...Array.from({ length: 50 }, () => 0), 42], 64)
    expect(new IntensityScaler(64).scale(buf, 'adaptive', 0.99)).toBe(42)
  })

  it('normalize：scale≤0/值≤0 → 0；值≥scale → 1；中间按 gamma=0.5 平方根压缩', () => {
    const s = new IntensityScaler(8)
    expect(s.normalize(5, 0)).toBe(0)
    expect(s.normalize(0, 10)).toBe(0)
    expect(s.normalize(10, 10)).toBe(1)
    expect(s.normalize(30, 10)).toBe(1) // 钳到 1
    expect(s.normalize(2.5, 10)).toBeCloseTo(Math.pow(0.25, 0.5), 6) // 0.25 → 0.5
  })
})

describe('intensityToAlpha', () => {
  it('强度 0 恒不画（返回 0），正强度线性映射进 [min,max] 并钳位', () => {
    expect(intensityToAlpha(0, 0.08, 0.78)).toBe(0)
    expect(intensityToAlpha(0.5, 0.08, 0.78)).toBeCloseTo(0.08 + 0.5 * 0.7, 6)
    expect(intensityToAlpha(5, 0.08, 0.78)).toBe(0.78) // 钳到上限
    expect(intensityToAlpha(0.001, 0.08, 0.78)).toBeGreaterThan(0)
  })

  it('min/max 传反时自动纠正，钳位恒成立', () => {
    expect(intensityToAlpha(1, 0.78, 0.08)).toBe(0.78)
    expect(intensityToAlpha(0, 0.78, 0.08)).toBe(0)
  })
})
