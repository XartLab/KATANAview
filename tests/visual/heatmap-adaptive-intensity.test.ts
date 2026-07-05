// tests/visual/heatmap-adaptive-intensity.test.ts —— issue #14：ring buffer 封顶 + 自适应强度
//
// 与 tests/visual/heatmap-ringbuffer.test.ts（issue #10 回归，只加不改）互补：
// 那边守 kd-feed liquidity lane 的帧形状/token 同步；这边守新数据结构本身的不变式——
//   1. ring buffer 封顶可证：任意写入量下 stats().size ≤ capacity 恒真（issue #14 AC-1）
//   2. 回卷/复用语义：逐出列的 Map 与 HeatLevel 对象被整列回收（热路径零分配稳态）
//   3. 自适应强度边界：空 / 全零 / 单点 / 部分填充 / 大墙离群 全部有定义且不除零
//   4. 强度/衰减默认值读 token，可按实例覆盖（issue #14 AC-2 的 schema 侧证明）

import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
} from '@/lib/heatmap-ring-buffer'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'
import { LIQUIDITY_HEATMAP_SPEC } from '@/components/terminal/panels/liquidity-heatmap'
import {
  advanceFixtureClock,
  configureDeterministicFixture,
  resetFixtureState,
  subscribeLane,
  type LiquidityFrame,
} from '@/lib/kd-feed'

// ─── 1. ring buffer 封顶 + 回卷 ────────────────────────────────────────────────

describe('HeatmapRingBuffer 封顶与回卷', () => {
  it('写入 2×capacity 列后 size 恒等于 capacity，pushed-evicted===size 不变式成立', () => {
    const cap = 64
    const buf = new HeatmapRingBuffer(cap)
    for (let i = 0; i < cap * 2; i++) {
      buf.push(1000 + i, 100)
      // 每一步都封顶——不是只在最后校验（soak 语义：任意时刻不越界）
      expect(buf.size).toBeLessThanOrEqual(cap)
    }
    const s = buf.stats()
    expect(s.size).toBe(cap)
    expect(s.capacity).toBe(cap)
    expect(s.pushed).toBe(cap * 2)
    expect(s.evicted).toBe(cap)
    expect(s.pushed - s.evicted).toBe(s.size)
  })

  it('回卷后逻辑顺序正确：at(0)=最旧存活列，ts 严格递增，newest=最后写入', () => {
    const cap = 8
    const buf = new HeatmapRingBuffer(cap)
    for (let i = 0; i < 13; i++) buf.push(i, 100)
    // 写了 13 列，容量 8 → 存活 [5..12]
    expect(buf.at(0)!.ts).toBe(5)
    expect(buf.newest()!.ts).toBe(12)
    let prev = -1
    buf.forEach((col, i) => {
      expect(col.ts).toBeGreaterThan(prev)
      expect(col.ts).toBe(5 + i)
      prev = col.ts
    })
    expect(buf.at(-1)).toBeNull()
    expect(buf.at(cap)).toBeNull()
  })

  it('逐出列整列回收：Map 实例与 HeatLevel 对象在回卷后被复用（零分配稳态可证）', () => {
    const cap = 4
    const buf = new HeatmapRingBuffer(cap)
    const first = buf.push(0, 100)
    addLevel(first, 100, 5, 0)
    const firstMap = first.levels
    const firstLevelObj = first.levels.get(100)!
    for (let i = 1; i < cap; i++) buf.push(i, 100)
    // 第 cap+1 次 push 逐出 first——返回的列应复用同一个 Map 实例
    const recycled = buf.push(cap, 100)
    expect(recycled.levels).toBe(firstMap)
    expect(recycled.levels.size).toBe(0)
    expect(recycled.colMax).toBe(0)
    // addLevel 应从池里取回原 HeatLevel 对象而非新建
    addLevel(recycled, 200, 7, 3)
    expect(recycled.levels.get(200)).toBe(firstLevelObj)
    expect(buf.stats().recycledColumns).toBe(1)
  })

  it('addLevel 同价位累加合并且 colMax 增量维护', () => {
    const buf = new HeatmapRingBuffer(4)
    const col = buf.push(0, 100)
    addLevel(col, 100, 5, 0)
    addLevel(col, 100, 2, 9)
    addLevel(col, 101, 0, 4)
    expect(col.levels.get(100)).toEqual({ bid: 7, ask: 9 })
    expect(col.levels.get(101)).toEqual({ bid: 0, ask: 4 })
    expect(col.colMax).toBe(9)
    expect(col.levels.size).toBe(2)
  })

  it('setCapacity 缩容保留最新列、扩容全量保留，不变式不破', () => {
    const buf = new HeatmapRingBuffer(10)
    for (let i = 0; i < 10; i++) buf.push(i, 100)
    buf.setCapacity(4)
    expect(buf.size).toBe(4)
    expect(buf.capacity).toBe(4)
    expect(buf.at(0)!.ts).toBe(6)
    expect(buf.newest()!.ts).toBe(9)
    buf.setCapacity(16)
    expect(buf.size).toBe(4) // 扩容不造假数据
    expect(buf.capacity).toBe(16)
    expect(buf.newest()!.ts).toBe(9)
    for (let i = 10; i < 40; i++) buf.push(i, 100)
    expect(buf.size).toBe(16)
    const s = buf.stats()
    expect(s.pushed - s.evicted).toBe(s.size)
  })

  it('2h soak 等价（14400 列 @500ms/tick）：全程封顶、无密度爆炸、计量一致', () => {
    const cap = INTERACTION_TOKENS.visibility.maxHeatmapColumns
    const buf = new HeatmapRingBuffer(cap)
    for (let i = 0; i < 14_400; i++) {
      const col = buf.push(i * 500, 100 + Math.sin(i / 100))
      for (let p = 0; p < 30; p++) {
        addLevel(col, 100 + p * 0.01, (i + p) % 17, (i * p) % 13)
      }
      if (i % 1000 === 0) expect(buf.size).toBeLessThanOrEqual(cap)
      // 密度爆炸守卫：单列价位数固定 30，不随时间增长
      if (i % 2000 === 0) expect(col.levels.size).toBeLessThanOrEqual(30)
    }
    const s = buf.stats()
    expect(s.size).toBe(cap)
    expect(s.pushed).toBe(14_400)
    expect(s.pushed - s.evicted).toBe(s.size)
    // 稳态回收在跑：全部逐出列被复用
    expect(s.recycledColumns).toBe(s.evicted)
  })
})

// ─── 2. 自适应强度归一化边界 ─────────────────────────────────────────────────

describe('IntensityScaler 归一化边界', () => {
  const scaler = new IntensityScaler(64)

  it('空 buffer → scale 0 → normalize 恒 0（不除零）', () => {
    const buf = new HeatmapRingBuffer(8)
    expect(scaler.scale(buf, 'adaptive')).toBe(0)
    expect(scaler.scale(buf, 'max')).toBe(0)
    expect(scaler.normalize(5, 0)).toBe(0)
  })

  it('全零挂单 → scale 0，全图不亮而非全图拉满', () => {
    const buf = new HeatmapRingBuffer(8)
    for (let i = 0; i < 8; i++) {
      const col = buf.push(i, 100)
      addLevel(col, 100, 0, 0)
    }
    expect(scaler.scale(buf, 'adaptive')).toBe(0)
    expect(scaler.scale(buf, 'max')).toBe(0)
  })

  it('单列单点 → 该点归一化为 1（自身即基准）', () => {
    const buf = new HeatmapRingBuffer(8)
    const col = buf.push(0, 100)
    addLevel(col, 100, 42, 0)
    const s = scaler.scale(buf, 'adaptive')
    expect(s).toBe(42)
    expect(scaler.normalize(42, s)).toBe(1)
    expect(scaler.normalize(0, s)).toBe(0)
  })

  it('部分填充（size < capacity）只在存活列上取分位，不被空槽稀释', () => {
    const buf = new HeatmapRingBuffer(100)
    for (let i = 0; i < 10; i++) {
      const col = buf.push(i, 100)
      addLevel(col, 100, 10, 0)
    }
    expect(scaler.scale(buf, 'adaptive', 0.99)).toBe(10)
    expect(scaler.scale(buf, 'max')).toBe(10)
  })

  it('大墙离群：adaptive(p99) 基准不被单列巨墙污染，max 模式则跟随巨墙', () => {
    const buf = new HeatmapRingBuffer(256)
    for (let i = 0; i < 200; i++) {
      const col = buf.push(i, 100)
      addLevel(col, 100, 10, 0)
    }
    const wall = buf.push(200, 100)
    addLevel(wall, 100, 1000, 0)
    const adaptive = scaler.scale(buf, 'adaptive', 0.99)
    const max = scaler.scale(buf, 'max')
    expect(max).toBe(1000)
    expect(adaptive).toBe(10) // p99 落在普通列——其余列强度不再全部 ≈0.1（即全图压黑）
    // 巨墙自身钳到 1，普通列恢复满强度
    expect(scaler.normalize(1000, adaptive)).toBe(1)
    expect(scaler.normalize(10, adaptive)).toBe(1)
    expect(scaler.normalize(10, max)).toBeCloseTo(0.1, 5)
  })

  it('分位数全零但存在非零峰值（极稀疏）→ 退化到最大值，避免除零拉满', () => {
    const buf = new HeatmapRingBuffer(256)
    for (let i = 0; i < 199; i++) {
      const col = buf.push(i, 100)
      addLevel(col, 100, 0, 0)
    }
    const only = buf.push(199, 100)
    addLevel(only, 100, 50, 0)
    // p50 的每列峰值是 0，但窗口内存在 50 → 基准退化为 50
    expect(scaler.scale(buf, 'adaptive', 0.5)).toBe(50)
  })

  it('intensityToAlpha 钳位于 [alphaMin, alphaMax]，强度 0 → alpha 0，min/max 传反自动纠正', () => {
    const { heatmapAlphaMin, heatmapAlphaMax } = INTERACTION_TOKENS.colorIntensity
    expect(intensityToAlpha(0, heatmapAlphaMin, heatmapAlphaMax)).toBe(0)
    expect(intensityToAlpha(1, heatmapAlphaMin, heatmapAlphaMax)).toBeCloseTo(heatmapAlphaMax, 10)
    expect(intensityToAlpha(0.001, heatmapAlphaMin, heatmapAlphaMax)).toBeGreaterThanOrEqual(heatmapAlphaMin)
    expect(intensityToAlpha(2, heatmapAlphaMin, heatmapAlphaMax)).toBeCloseTo(heatmapAlphaMax, 10) // 超界强度钳 1
    expect(intensityToAlpha(1, heatmapAlphaMax, heatmapAlphaMin)).toBeCloseTo(heatmapAlphaMax, 10) // 传反纠正
  })
})

// ─── 3. 设置 schema 默认值读 token（AC：强度/衰减读 token，可按实例覆盖） ────────

describe('LHM 设置 schema 与 token 同步', () => {
  const fields = new Map(LIQUIDITY_HEATMAP_SPEC.settings.map((f) => [f.key, f]))

  it('settings 非空且 key 无重复（panel-registry withSettingsProps 的注入信号）', () => {
    expect(LIQUIDITY_HEATMAP_SPEC.settings.length).toBeGreaterThan(0)
    expect(fields.size).toBe(LIQUIDITY_HEATMAP_SPEC.settings.length)
  })

  it('容量/强度/衰减/列宽默认值逐一等于 interactionTokens——token 是唯一出厂真相源', () => {
    const t = INTERACTION_TOKENS
    expect(fields.get('capacity')?.default).toBe(t.visibility.maxHeatmapColumns)
    expect(fields.get('intensity')?.default).toBe(t.colorIntensity.heatmapAlphaMax)
    expect(fields.get('columnDecay')?.default).toBe(t.colorIntensity.heatmapColumnDecay)
    expect(fields.get('colWidth')?.default).toBe(t.density.heatmapColumnWidth)
  })

  it('强度模式与色带是受控枚举 select（禁自由输入，避免渲染层吃到未知值）', () => {
    const mode = fields.get('intensityMode')
    expect(mode?.kind).toBe('select')
    expect(mode?.options?.map((o) => o.value)).toEqual(['adaptive', 'max'])
    const palette = fields.get('palette')
    expect(palette?.kind).toBe('select')
    expect(palette?.options?.length).toBeGreaterThanOrEqual(3)
  })
})

// ─── 4. kd-feed liquidity lane → ring buffer 端到端（确定性 fixture） ───────────

describe('kd-feed liquidity lane 喂入 ring buffer（确定性快进）', () => {
  beforeEach(() => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 14, startMs: 1_700_000_000_000 })
  })
  afterEach(() => {
    configureDeterministicFixture(null)
    resetFixtureState()
  })

  it('30 分钟等价快进后列数封顶、全值有限、newest 跟随 lane mid', () => {
    const cap = INTERACTION_TOKENS.visibility.maxHeatmapColumns
    const buf = new HeatmapRingBuffer(cap)
    let lastMid = NaN
    const unsub = subscribeLane('VISUAL-TEST-HEATMAP-I14', 'liquidity', (frame) => {
      const f = frame as LiquidityFrame
      const col = buf.push(Date.now(), f.mid)
      for (const [p, q] of f.book.bids) addLevel(col, p, q, 0)
      for (const [p, q] of f.book.asks) addLevel(col, p, 0, q)
      lastMid = f.mid
    })
    advanceFixtureClock(3600)
    unsub()

    const s = buf.stats()
    expect(s.size).toBeLessThanOrEqual(cap)
    expect(s.pushed).toBe(3600)
    expect(s.pushed - s.evicted).toBe(s.size)
    expect(buf.newest()!.lastPrice).toBe(lastMid)
    buf.forEach((col) => {
      expect(Number.isFinite(col.colMax)).toBe(true)
      expect(col.colMax).toBeGreaterThanOrEqual(0)
    })
  })
})
