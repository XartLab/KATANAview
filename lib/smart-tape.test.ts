// smart-tape.ts 覆盖：聚合（spec 验收#1/#2）/ 过滤降权 / 大单分级边界 / 分离打印官方约束 /
// tick 方向 / Speed of Tape 窗口与封顶 / 配置读取回落。全部固定输入序列断言。
import { describe, expect, it } from 'vitest'
import type { TradePrint } from './orderflow-data'
import { INTERACTION_TOKENS } from './interactionTokens'
import {
  aggregateTapePrints,
  annotateTapeRows,
  classifyTradeMagnitude,
  computeTapeSpeed,
  computeVisibleStats,
  formatTapeTime,
  pushSpeedSample,
  readTapeConfig,
  TAPE_SPEED_LABELS,
  type SmartTapeConfig,
} from './smart-tape'

const T = INTERACTION_TOKENS.tape

function print(
  id: number,
  price: number,
  size: number,
  side: 'buy' | 'sell',
  time = '10:00:00',
): TradePrint {
  return { id, time, price, size, side }
}

/** 默认配置基底：测试里只覆写关心的字段 */
function cfg(overrides: Partial<SmartTapeConfig> = {}): SmartTapeConfig {
  return { ...readTapeConfig(undefined), ...overrides }
}

describe('interactionTokens.tape（issue #15 新增 token 组）', () => {
  it('暴露 tape 组且大单阈值 = 原 tape.tsx BLOCK_SIZE 迁移原值 100', () => {
    expect(T).toBeDefined()
    expect(T.largeTradeThreshold).toBe(100)
    expect(T.rowHeightPx).toBe(22) // 原 terminal.css .tape-row height 原值
  })

  it('分级倍数/速度阈值严格递增（分级语义前提）', () => {
    const [m1, m2, m3] = T.largeTradeTierMultipliers
    expect(m1).toBeLessThan(m2)
    expect(m2).toBeLessThan(m3)
    const [s1, s2, s3] = T.speedLevelThresholds
    expect(s1).toBeLessThan(s2)
    expect(s2).toBeLessThan(s3)
  })

  it('不含任何颜色值——色相恒由 --term-up/--term-down 决定（涨跌色铁律）', () => {
    for (const value of Object.values(T)) {
      if (typeof value === 'string') {
        // 不允许出现 hex/rgb 之类颜色串（token 铁律见 interactionTokens.ts 文件头）
        expect(value).not.toMatch(/#|rgb|hsl/i)
      }
    }
  })
})

describe('aggregateTapePrints（Show Cumulative Ticks）', () => {
  // spec 验收#1：连续 5 笔同价位同方向的小额打印必须聚合为 1 行，总量=5 笔之和
  const five = [
    print(4, 100.02, 3, 'buy', '10:00:02'),
    print(3, 100.02, 5, 'buy', '10:00:02'),
    print(2, 100.02, 2, 'buy', '10:00:01'),
    print(1, 100.02, 7, 'buy', '10:00:01'),
    print(0, 100.02, 3, 'buy', '10:00:00'),
  ]

  it('聚合开启：5 笔同价同向 → 1 行，size=总和 20，count=5（spec 验收#1）', () => {
    const rows = aggregateTapePrints(five, true)
    expect(rows).toHaveLength(1)
    expect(rows[0].size).toBe(3 + 5 + 2 + 7 + 3)
    expect(rows[0].count).toBe(5)
  })

  it('聚合行 id 取时间序首笔（key 稳定，增量到达行原地长大）、time 取最新一笔', () => {
    const rows = aggregateTapePrints(five, true)
    expect(rows[0].id).toBe(0)
    expect(rows[0].time).toBe('10:00:02')
  })

  it('聚合关闭：同样 5 笔分别展示为 5 行不合并，count 全为 1（spec 验收#2）', () => {
    const rows = aggregateTapePrints(five, false)
    expect(rows).toHaveLength(5)
    expect(rows.map((r) => r.count)).toEqual([1, 1, 1, 1, 1])
    expect(rows.map((r) => r.size)).toEqual([3, 5, 2, 7, 3])
  })

  it('混合序列：价格或方向变化即断开 run（相同价不同向 / 相同向不同价均不合并）', () => {
    const mixed = [
      print(5, 100.04, 2, 'buy'),
      print(4, 100.04, 3, 'buy'), // 与 5 合并
      print(3, 100.04, 4, 'sell'), // 同价不同向 → 断开
      print(2, 100.02, 5, 'sell'), // 同向不同价 → 断开
      print(1, 100.02, 6, 'sell'), // 与 2 合并
      print(0, 100.04, 7, 'buy'), // 非相邻同价同向 → 不跨隔合并
    ]
    const rows = aggregateTapePrints(mixed, true)
    expect(rows.map((r) => [r.price, r.side, r.size, r.count])).toEqual([
      [100.04, 'buy', 5, 2],
      [100.04, 'sell', 4, 1],
      [100.02, 'sell', 11, 2],
      [100.04, 'buy', 7, 1],
    ])
  })

  it('不改入参（纯函数）', () => {
    const before = five.map((p) => ({ ...p }))
    aggregateTapePrints(five, true)
    expect(five).toEqual(before)
  })
})

describe('classifyTradeMagnitude（大单高亮分级）', () => {
  // 阈值 100 × 倍数 [1,4,12] → 档界 100/400/1200
  it.each([
    [99, 0],
    [100, 1], // 恰好达阈值 → 1 档（含等号）
    [399, 1],
    [400, 2],
    [1199, 2],
    [1200, 3],
    [99999, 3],
  ] as const)('size=%i → %i 档', (size: number, expected: number) => {
    expect(classifyTradeMagnitude(size, 100, [1, 4, 12])).toBe(expected)
  })

  it('阈值 0 = 关闭大单高亮，任何 size 都是 0 档', () => {
    expect(classifyTradeMagnitude(99999, 0)).toBe(0)
  })

  it('默认倍数来自 token', () => {
    const base = T.largeTradeThreshold
    expect(classifyTradeMagnitude(base * T.largeTradeTierMultipliers[2], base)).toBe(3)
  })
})

describe('annotateTapeRows（过滤降权 + 分离打印约束 + tick 方向）', () => {
  const rows = aggregateTapePrints(
    [
      print(3, 100.04, 400, 'buy'),
      print(2, 100.02, 150, 'sell'),
      print(1, 100.02, 50, 'sell'),
      print(0, 100.03, 5, 'buy'),
    ],
    false,
  )

  it('filterMin：低于下限的行降权（dimmed），不移除——行数不变（spec 交互#6 推断决策）', () => {
    const out = annotateTapeRows(rows, cfg({ filterMin: 10 }))
    expect(out).toHaveLength(4)
    expect(out.map((r) => r.dimmed)).toEqual([false, false, false, true]) // 仅 size=5 降权
  })

  it('filterMax：高于上限的行降权；0=无上限不触发', () => {
    const capped = annotateTapeRows(rows, cfg({ filterMax: 200 }))
    expect(capped.map((r) => r.dimmed)).toEqual([true, false, false, false]) // 仅 size=400 降权
    const uncapped = annotateTapeRows(rows, cfg({ filterMax: 0 }))
    expect(uncapped.every((r) => !r.dimmed)).toBe(true)
  })

  it('分离打印过滤：聚合关闭时按范围命中（sepMax=0 视为无上限）', () => {
    const out = annotateTapeRows(rows, cfg({ aggregate: false, sepMin: 100, sepMax: 300 }))
    expect(out.map((r) => r.sepHit)).toEqual([false, true, false, false]) // 仅 size=150 命中
    const openEnd = annotateTapeRows(rows, cfg({ aggregate: false, sepMin: 100, sepMax: 0 }))
    expect(openEnd.map((r) => r.sepHit)).toEqual([true, true, false, false])
  })

  it('官方约束：聚合开启时分离打印过滤整体失效（sepHit 恒 false）', () => {
    const out = annotateTapeRows(rows, cfg({ aggregate: true, sepMin: 100, sepMax: 300 }))
    expect(out.every((r) => !r.sepHit)).toBe(true)
  })

  it('tickDir：相对时间序上一笔 1/-1/0，最旧一行无上一笔 → 0', () => {
    // 最新在前价格 [100.04, 100.02, 100.02, 100.03]：
    // 100.04>100.02→+1；100.02==100.02→0；100.02<100.03→-1；100.03 无上一笔→0
    const out = annotateTapeRows(rows, cfg())
    expect(out.map((r) => r.tickDir)).toEqual([1, 0, -1, 0])
  })

  it('magnitude 与 dimmed 独立叠加（大单也可能被 filterMax 降权）', () => {
    const out = annotateTapeRows(rows, cfg({ filterMax: 200, largeThreshold: 100 }))
    expect(out[0].magnitude).toBe(2) // 400 手 = 2 档
    expect(out[0].dimmed).toBe(true) // 同时被 filterMax=200 降权
  })
})

describe('Speed of Tape（推断实现：滚动窗口笔/秒 + 四级活跃度）', () => {
  it('窗口内样本求和 / 秒数；窗口外样本剔除', () => {
    const samples = [
      { t: 1_000, n: 4 }, // 窗口外（cutoff=5000）
      { t: 6_000, n: 3 },
      { t: 8_000, n: 5 },
      { t: 10_000, n: 7 },
    ]
    const { perSec } = computeTapeSpeed(samples, 10_000, 5_000, [2, 6, 12])
    expect(perSec).toBe((3 + 5 + 7) / 5)
  })

  it.each([
    [5, 0], // 1 笔/s → 平静
    [15, 1], // 3 笔/s → 活跃
    [35, 2], // 7 笔/s → 急速
    [60, 3], // 12 笔/s → 爆发（含等号）
  ] as const)('5s 窗口内 %i 笔 → 等级 %i', (total: number, level: number) => {
    const out = computeTapeSpeed([{ t: 9_000, n: total }], 10_000, 5_000, [2, 6, 12])
    expect(out.level).toBe(level)
  })

  it('四级中文标签与等级一一对应', () => {
    expect(TAPE_SPEED_LABELS).toHaveLength(4)
    expect(TAPE_SPEED_LABELS[3]).toBe('爆发')
  })

  it('pushSpeedSample：窗口外样本修剪 + cap 硬上限（ring buffer 封顶可证）', () => {
    let samples: { t: number; n: number }[] = []
    // 连灌 200 帧（每 500ms 一帧），远超 cap=8
    for (let i = 0; i < 200; i++) {
      samples = pushSpeedSample(samples, { t: i * 500, n: 2 }, 5_000, 8)
    }
    expect(samples.length).toBeLessThanOrEqual(8)
    // 最新样本必在，最旧样本必已被逐出
    expect(samples[samples.length - 1].t).toBe(199 * 500)
    expect(samples[0].t).toBeGreaterThan(0)
  })

  it('pushSpeedSample 不改入参（纯函数）', () => {
    const orig = [{ t: 1000, n: 1 }]
    const before = [...orig]
    pushSpeedSample(orig, { t: 2000, n: 2 }, 5000, 8)
    expect(orig).toEqual(before)
  })
})

describe('computeVisibleStats（avgVol / 买卖力量指示器数据源）', () => {
  it('固定序列均量与买方占比', () => {
    const rows = aggregateTapePrints(
      [
        print(3, 100.04, 10, 'buy'),
        print(2, 100.02, 20, 'sell'),
        print(1, 100.06, 30, 'buy'),
        print(0, 100.08, 40, 'buy'),
      ],
      false,
    )
    const { avgVol, buyRatio } = computeVisibleStats(rows)
    expect(avgVol).toBe(25)
    expect(buyRatio).toBe(0.75)
  })

  it('空窗口回落中性值（不出 NaN）', () => {
    const { avgVol, buyRatio } = computeVisibleStats([])
    expect(avgVol).toBe(0)
    expect(buyRatio).toBe(0.5)
  })
})
describe('formatTapeTime（Time 列精度）', () => {
  it('显示毫秒时补齐三位，关闭时直接截断不四舍五入', () => {
    expect(formatTapeTime('10:00:01.2', undefined, true)).toBe('10:00:01.200')
    expect(formatTapeTime('10:00:01', 1_234, true)).toBe('10:00:01.234')
    expect(formatTapeTime('10:00:01.999', undefined, false)).toBe('10:00:01')
  })
})


describe('readTapeConfig（配置读取回落）', () => {
  it('undefined → token 出厂默认全量', () => {
    const c = readTapeConfig(undefined)
    expect(c.aggregate).toBe(T.aggregationEnabled)
    expect(c.filterMin).toBe(T.cumulativeMinVolume)
    expect(c.filterMax).toBe(T.cumulativeMaxVolume)
    expect(c.largeThreshold).toBe(T.largeTradeThreshold)
    expect(c.sepMin).toBe(T.separatedMinVolume)
    expect(c.sepMax).toBe(T.separatedMaxVolume)
    expect(c.showSpeed).toBe(T.showSpeedIndicator)
    expect(c.showNotional).toBe(T.showNotionalColumn)
    expect(c.compactVolume).toBe(T.minimizeVolumeValues)
    expect(c.rowHeight).toBe(T.rowHeightPx)
    expect(c.showMilliseconds).toBe(false)
  })

  it('合法覆盖生效（数字字符串也接受——FieldSpec number 输入框产物）', () => {
    const c = readTapeConfig({ aggregate: false, filterMin: '25', largeThreshold: 200, showMilliseconds: true })
    expect(c.aggregate).toBe(false)
    expect(c.filterMin).toBe(25)
    expect(c.largeThreshold).toBe(200)
    expect(c.showMilliseconds).toBe(true)
  })

  it('非法值（负数/NaN/类型不符）回落默认；行高 <12px 钳回默认', () => {
    const c = readTapeConfig({
      filterMin: -5,
      filterMax: 'abc',
      aggregate: 'yes',
      rowHeight: 3,
    })
    expect(c.filterMin).toBe(T.cumulativeMinVolume)
    expect(c.filterMax).toBe(T.cumulativeMaxVolume)
    expect(c.aggregate).toBe(T.aggregationEnabled)
    expect(c.rowHeight).toBe(T.rowHeightPx)
  })
})
