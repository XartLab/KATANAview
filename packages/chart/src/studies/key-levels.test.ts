// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import fixture from './fixtures/key-levels-tsp.json'
import {
  aggregateLevels,
  computeKeyLevels,
  KEY_LEVEL_GROUPS,
  nearbyLevels,
  roundHalfEven,
  type KeyLevel,
} from './key-levels'

// 金样例：fixtures/key-levels-tsp.json 的 levels 是 TSP（shy3130/tick-stock-panel，MIT，commit a8d1ae5）的
// backend/app/indicators/levels.py 的 compute_levels 在同一组日 K 上跑出来的原样输出（polars 1.44.0；ma20 / ma60 / boll / atr_14 按它的
// pipeline.py 的口径现算后喂进去）。TSP 仓库里没有价位的测试与夹具，所以日 K 是按固定种子生成的（random.Random(seed) 的随机游走加几个手放的缺口），
// 五组：320 根带换手率（成交密集区衰减、250 日极值）、130 根没有换手率（纯累加、整数关口步长 0.5）、90 根高价（步长 10、MA120 不够）、
// 260 根一路下跌（斐波那契从低点往上量、向下缺口）、12 根（大多数组门槛不够）。生成脚本的做法见 JSON 里没有的部分：
// 把 levels.py 按文件路径 import，DataFrame 里加 ma20 = rolling_mean(20)、ma60、_boll_std = rolling_std(20)、boll_upper / lower = ma20 ± 2 × std、
// _tr = max(h − l, |h − 前收|, |l − 前收|)、atr_14 = _tr.ewm_mean(alpha = 1/14, adjust = False)，再 compute_levels(df)。
// 比较：每组的价位个数与先后、价、方向、强度、档位逐项一致；价位都取到分，所以价逐个相等（差不超过 1e-9）。

type Case = {
  bars: (number | null)[][]
  levels: Record<string, { value: number; label: string; side: string; strength: string; rank?: number }[]>
}
const cases = Object.entries(fixture as unknown as Record<string, Case>).filter(([name]) => !name.startsWith('_'))

const toBars = (rows: (number | null)[][]): Bar[] =>
  rows.map(([open, high, low, close, volume], index) => ({
    time: Date.UTC(2026, 0, 1) + index * 86_400_000,
    open: open!,
    high: high!,
    low: low!,
    close: close!,
    volume: volume!,
  }))
const turnoverOf = (rows: (number | null)[][]) => rows.map((row) => row[5])

/** 原版的中文名。id 是我们的种类码；这里把它还原成 TSP 的 label，证明每个价位的「是什么」也对上了。 */
function tspLabel(level: KeyLevel): string {
  const { id } = level
  const fixed: Record<string, string> = {
    poc: '成交密集区(POC)',
    node: '成交密集区',
    P: '枢轴位 P',
    'swing-high': '前高',
    'swing-low': '前低',
    'boll-upper': '布林上轨',
    'boll-lower': '布林下轨',
    'boll-mid': '布林中轨',
    'atr+2': 'ATR 上轨(+2)',
    'atr+1.5': 'ATR 上轨(+1.5)',
    'atr-1.5': 'ATR 下轨(-1.5)',
    'atr-2': 'ATR 下轨(-2)',
    'gap-up': '向上缺口',
    'gap-down': '向下缺口',
  }
  if (fixed[id]) return fixed[id]
  if (/^R\d$/.test(id)) return `压力位 ${id}`
  if (/^S\d$/.test(id)) return `支撑位 ${id}`
  if (/^high\d+$/.test(id)) return `${id.slice(4)}日新高`
  if (/^low\d+$/.test(id)) return `${id.slice(3)}日新低`
  if (id === 'keltner-upper' || id === 'keltner-lower') {
    const name = { keltner_s: '短期', keltner_m: '中期', keltner_l: '长期' }[level.group as string]
    return `${name}通道${id === 'keltner-upper' ? '上轨' : '下轨'}`
  }
  if (id.startsWith('fib')) return `Fib ${id.slice(3)}%`
  if (id === 'round') return `整数关口 ${level.value}`
  throw new Error(`没见过的 id：${id}`)
}

describe('computeKeyLevels 对 TSP 的 compute_levels 金样例', () => {
  for (const [name, expected] of cases) {
    it(`${name}：11 组的价位逐项一致`, () => {
      const levels = computeKeyLevels(toBars(expected.bars), { turnover: turnoverOf(expected.bars) })
      for (const group of KEY_LEVEL_GROUPS) {
        const want = expected.levels[group]
        const got = levels[group]
        expect(
          got.map((level) => tspLabel(level)),
          `${name} ${group} 的名字`,
        ).toEqual(want.map((level) => level.label))
        got.forEach((level, index) => {
          const tag = `${name} ${group}[${index}] ${level.label}`
          expect(Math.abs(level.value - want[index].value), `${tag} 价`).toBeLessThan(1e-9)
          expect(level.side, `${tag} 方向`).toBe(want[index].side)
          expect(level.strength, `${tag} 强度`).toBe(want[index].strength)
          expect(level.rank, `${tag} 档位`).toBe(want[index].rank)
        })
      }
    })
  }

  it('夹具里该有的都有：5 组里 11 个价位组全都出现过非空，缺口两个方向、斐波那契两个方向都有', () => {
    const seen = new Set<string>()
    for (const [, c] of cases)
      for (const [group, list] of Object.entries(c.levels)) if (list.length > 0) seen.add(group)
    expect([...seen].sort()).toEqual([...KEY_LEVEL_GROUPS].sort())
    const labels = cases.flatMap(([, c]) =>
      Object.values(c.levels)
        .flat()
        .map((level) => level.label),
    )
    for (const label of ['向上缺口', '向下缺口', '前高', '前低', '250日新高', '成交密集区(POC)'])
      expect(labels).toContain(label)
  })

  it('没有换手率列时成交密集区走纯累加（原版没有 turnover_rate 列的分支），有换手率时结果会变', () => {
    const c = cases.find(([name]) => name === 'long_turnover')![1]
    const bars = toBars(c.bars)
    const plain = computeKeyLevels(bars).sr.map((level) => level.value)
    const decayed = computeKeyLevels(bars, { turnover: turnoverOf(c.bars) }).sr.map((level) => level.value)
    expect(decayed).toEqual(c.levels.sr.map((level) => level.value))
    expect(plain).not.toEqual(decayed)
  })

  it('空日 K 每组都是空', () => {
    const levels = computeKeyLevels([])
    for (const group of KEY_LEVEL_GROUPS) expect(levels[group]).toEqual([])
  })

  it('precision 改取整位数（ETF 的最小价位 0.001）', () => {
    const c = cases.find(([name]) => name === 'mid_no_turnover')![1]
    const bars = toBars(c.bars)
    const fine = Object.values(computeKeyLevels(bars, { precision: 3 })).flat()
    const coarse = Object.values(computeKeyLevels(bars)).flat()
    // 两种取整给出同样的价位，差不超过半分，且至少有一个价写满了第三位。
    expect(fine).toHaveLength(coarse.length)
    fine.forEach((level, index) => expect(Math.abs(level.value - coarse[index].value)).toBeLessThanOrEqual(0.0051))
    expect(fine.some((level) => level.value !== roundHalfEven(level.value, 2))).toBe(true)
  })
})

describe('取整与聚合的小函数', () => {
  // 手算：12.125 与 12.375 在二进制里正好是平局，Python 的 round(12.125, 2) = 12.12、round(12.375, 2) = 12.38（取偶数）；
  // 2.675 在二进制里是 2.67499999…，不是平局，两边都得 2.67。
  it('roundHalfEven 同 Python 的 round', () => {
    expect(roundHalfEven(12.125, 2)).toBe(12.12)
    expect(roundHalfEven(12.375, 2)).toBe(12.38)
    expect(roundHalfEven(2.675, 2)).toBe(2.67)
    expect(roundHalfEven(10, 2)).toBe(10)
    expect(roundHalfEven(0.5, 0)).toBe(0)
    expect(roundHalfEven(1.5, 0)).toBe(2)
  })

  // 手算：-15.875 与 -12.125 是平局，Python 的 round(-15.875, 2) = -15.88（7 是奇数，向绝对值大的取）、round(-12.125, 2) = -12.12（2 是偶数）；
  // -2.675 不是平局（2.67499999…），得 -2.67。S2 的例子：high=30、low=1、close=8.375，pivot = 13.125，S2 = pivot − (high − low) = -15.875，不能变成正价 15.88。
  it('枢轴点 S2 原值为负且正好是平局（high=30、low=1、close=8.375）时仍是负的 -15.88，不变成正价', () => {
    const bar: Bar = { time: 0, open: 8, high: 30, low: 1, close: 8.375, volume: 1 }
    const s2 = computeKeyLevels([bar]).pivot.find((level) => level.id === 'S2')
    expect(s2?.value).toBe(-15.88)
  })

  it('roundHalfEven 负数平局保留负号，按绝对值选取整结果', () => {
    expect(roundHalfEven(-15.875, 2)).toBe(-15.88)
    expect(roundHalfEven(-12.125, 2)).toBe(-12.12)
    expect(roundHalfEven(-2.675, 2)).toBe(-2.67)
    expect(roundHalfEven(-1.5, 0)).toBe(-2)
    expect(roundHalfEven(-0.5, 0)).toBe(0)
  })

  // 手算：10、10.05、10.1 逐个比前一个代表值：10.05 / 10 − 1 = 0.5% ≤ 1%，并进去、代表值换成 10.05；10.1 对 10.05 是 0.497% ≤ 1%，再并，代表值 10.1；
  // 11 对 10.1 是 8.9%，另起一个。
  it('aggregateLevels 把相邻相差不超过容差的并成一个，留较高的', () => {
    expect(aggregateLevels([11, 10.1, 10, 10.05], 0.01)).toEqual([10.1, 11])
    expect(aggregateLevels([], 0.01)).toEqual([])
  })
})

describe('nearbyLevels：现价两侧最近的价位', () => {
  const level = (value: number, group: KeyLevel['group'] = 'sr'): KeyLevel => ({
    group,
    id: 'node',
    label: 'x',
    value,
    side: 'neutral',
    strength: 'medium',
  })
  // 手算：现价 10，价位 9.0 9.5 9.9 10.2 10.5 11 12 8；同价 10.5 出现两次只留一条。
  it('每侧取最近的 3 条，同价只留一条，带距离百分比', () => {
    const { above, below } = nearbyLevels(
      [
        level(12),
        level(11),
        level(10.5),
        level(10.5, 'pivot'),
        level(10.2),
        level(9.9),
        level(9.5),
        level(9),
        level(8),
      ],
      10,
    )
    expect(above.map((l) => l.value)).toEqual([10.2, 10.5, 11])
    expect(below.map((l) => l.value)).toEqual([9.9, 9.5, 9])
    expect(above[1].group).toBe('sr')
    expect(above[0].distance).toBeCloseTo(2, 9)
    expect(below[0].distance).toBeCloseTo(-1, 9)
  })

  it('等于现价的不算哪一侧，现价不是正数两侧都空', () => {
    expect(nearbyLevels([level(10)], 10)).toEqual({ above: [], below: [] })
    expect(nearbyLevels([level(10)], 0)).toEqual({ above: [], below: [] })
  })
})
