// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { classifyPhases, ladderStats, percentileRank, phaseEma, type PhaseInput } from './cn-regime'
import type { DatasetRow } from './wire/dataset'

const up = (symbol: string, streak: number): DatasetRow => ({ symbol, streak })
const prev = (symbol: string, prevStreak: number): DatasetRow => ({ symbol, prevStreak })

describe('梯队指标', () => {
  it('首板、二板以上、三板以上、五板以上宽度，高度，非空档数，完整度', () => {
    const limitUp = [up('a', 1), up('b', 1), up('c', 2), up('d', 3), up('e', 3), up('f', 5)]
    const stats = ladderStats({ limitUp, prevLimitUp: [] })
    expect(stats).toMatchObject({ height: 5, firstBoard: 2, ge2: 4, ge3: 3, ge5: 1, rungs: 3 })
    // 2 到 5 板四档里 2、3、5 三档非空：3 ÷ 4。
    expect(stats.completeness).toBe(0.75)
    // 昨日涨停池是空的：池 0 家，晋级率没有。
    expect(stats).toMatchObject({ promoPool: 0, promoOk: 0, promoRate: null })
  })

  it('高度不到 3 板，梯队完整度是 null（TSP 文档写 null，代码给 0，我们按文档）', () => {
    expect(ladderStats({ limitUp: [up('a', 1), up('b', 2)], prevLimitUp: [] }).completeness).toBeNull()
  })

  it('晋级率：昨日涨停池里今天连板数 +1 的占比；池不足 10 家是 null，够了才给', () => {
    const pool = Array.from({ length: 10 }, (_, index) => prev(`s${index}`, 1))
    const sealed = [up('s0', 2), up('s1', 2), up('s2', 2), up('x', 1)]
    const stats = ladderStats({ limitUp: sealed, prevLimitUp: pool })
    expect(stats).toMatchObject({ promoPool: 10, promoOk: 3, promoRate: 0.3 })
    const small = ladderStats({ limitUp: sealed, prevLimitUp: pool.slice(0, 9) })
    expect(small).toMatchObject({ promoPool: 9, promoRate: null })
  })
})

describe('连板数缺失不当 0（#2430 审查）', () => {
  const pool = Array.from({ length: 10 }, (_, index) => prev(`s${index}`, 1))
  const unknown = (symbol: string): DatasetRow => ({ symbol, streak: null })

  it('同一批十只昨天首板、今天仍在涨停池、连板数全缺：高度、家数、晋级都是未知', () => {
    const stats = ladderStats({ limitUp: pool.map((row) => unknown(row.symbol as string)), prevLimitUp: pool })
    expect(stats).toMatchObject({
      height: null,
      firstBoard: null,
      ge2: null,
      ge3: null,
      ge5: null,
      rungs: null,
      completeness: null,
      promoPool: 10,
      promoOk: null,
      promoRate: null,
    })
  })

  it('昨天的连板数缺失：晋级池判不了；缺数的票不在昨日池里时晋级照算', () => {
    const lost = ladderStats({ limitUp: [up('s0', 2)], prevLimitUp: [{ symbol: 's0', prevStreak: null }] })
    expect(lost).toMatchObject({ height: 2, promoPool: null, promoOk: null, promoRate: null })
    const other = ladderStats({ limitUp: [up('s0', 2), unknown('x')], prevLimitUp: pool })
    expect(other).toMatchObject({ height: null, promoPool: 10, promoOk: 1, promoRate: 0.1 })
  })
})

describe('EMA', () => {
  it('第一个值起步，缺值沿用上一个平滑值，开头缺的用第一个有值的回填，全缺是 0', () => {
    expect(phaseEma([3, 6, null, 9], 0.5)).toEqual([3, 4.5, 4.5, 6.75])
    expect(phaseEma([null, null, 4], 0.5)).toEqual([4, 4, 4])
    expect(phaseEma([null, null], 0.5)).toEqual([0, 0])
  })
})

const day = (over: Partial<PhaseInput>): PhaseInput => ({
  height: 3,
  firstBoard: 40,
  ge2: 10,
  promo: 0.2,
  seal: 0.7,
  level: null,
  ...over,
})
const repeat = (count: number, input: PhaseInput) => Array.from({ length: count }, () => input)

describe('阶段', () => {
  it('高度、二板以上宽度、首板都贴地：冰点', () => {
    expect(new Set(classifyPhases(repeat(6, day({ height: 2, ge2: 3, firstBoard: 10, promo: 0.1 }))))).toEqual(
      new Set(['ice']),
    )
  })

  it('高度 8、二板以上 20、晋级率 0.3：主升', () => {
    expect(classifyPhases(repeat(4, day({ height: 8, ge2: 20, promo: 0.3 })))[3]).toBe('rally')
  })

  it('二板以上 60：高潮（优先于主升）', () => {
    expect(classifyPhases(repeat(3, day({ height: 9, ge2: 60, promo: 0.4 })))[2]).toBe('climax')
  })

  it('自高位回落、晋级率塌到 0.1：退潮；两日确认才切，单日翻转不算', () => {
    // 前 6 天是主升，之后晋级率崩、二板以上宽度回落。
    const strong = repeat(6, day({ height: 8, ge2: 25, promo: 0.3 }))
    const labels = classifyPhases([...strong, day({ height: 4, ge2: 5, promo: 0.02, seal: 0.4 })])
    // 只出现一天的新标签还不切换：第 7 天仍是主升。
    expect(labels.slice(0, 6)).toEqual(Array(6).fill('rally'))
    expect(labels[6]).toBe('rally')
  })

  it('弱档否决：情绪档位是偏弱 / 弱势时，正向阶段降为修复；没存档位（null）不否决', () => {
    const rally = day({ height: 8, ge2: 20, promo: 0.3 })
    expect(classifyPhases(repeat(3, { ...rally, level: 'frozen' }))).toEqual(['repair', 'repair', 'repair'])
    expect(classifyPhases(repeat(3, { ...rally, level: 'cold' }))[2]).toBe('repair')
    expect(classifyPhases(repeat(3, { ...rally, level: 'warm' }))[2]).toBe('rally')
    expect(classifyPhases(repeat(3, rally))[2]).toBe('rally')
  })

  it('什么都不符合：修复（兜底）', () => {
    expect(classifyPhases(repeat(3, day({ height: 6, ge2: 10, firstBoard: 60, promo: 0.2 })))[2]).toBe('repair')
  })
})

describe('历史分位', () => {
  it('不高于这一天的占比（含它自己），没值的日子与不足两个有数的日子是 null', () => {
    const values = [1, 2, 3, null, 4]
    expect(percentileRank(values, 0)).toBe(25)
    expect(percentileRank(values, 2)).toBe(75)
    expect(percentileRank(values, 4)).toBe(100)
    expect(percentileRank(values, 3)).toBeNull()
    expect(percentileRank([5, null], 0)).toBeNull()
  })
})
