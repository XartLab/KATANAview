// SPDX-License-Identifier: AGPL-3.0-only
// 连板梯队与市场情绪（#631）的金样例：一小份手写的四池，期望值逐项手算。
import { describe, expect, it } from 'vite-plus/test'
import { cnLadderRows, cnSentimentRow, type CnPools } from './cn-pools-derived'
import { CN_LADDER, CN_SENTIMENT } from './wire/cn/derived'

const sealed = (symbol: string, streak: number, firstSealedAt: number, changePercent = 10) => ({
  symbol,
  name: symbol,
  streak,
  firstSealedAt,
  changePercent,
  sealAmount: 1e8,
  breaks: 0,
  industry: 'X',
})
const prev = (symbol: string, prevStreak: number, changePercent: number) => ({
  symbol,
  name: symbol,
  prevStreak,
  changePercent,
  industry: 'X',
})

// 昨天：A 2 板，B、C、D 1 板，E 3 板。今天：A 3 板（2 进 3 成功），B 2 板（1 进 2 成功），C 炸板，D 跌停，E 没涨停（+1.5%）；
// 首板 F、G（G 先封）。炸板池还有一只昨天不在池里的 H。
const POOLS: CnPools = {
  limitUp: [sealed('A', 3, 300), sealed('B', 2, 200), sealed('F', 1, 500), sealed('G', 1, 100)],
  broken: [{ symbol: 'C' }, { symbol: 'H' }],
  limitDown: [{ symbol: 'D' }],
  prevLimitUp: [prev('A', 2, 10), prev('B', 1, 10), prev('C', 1, 4), prev('D', 1, -10), prev('E', 3, 1.5)],
}

describe('连板梯队（cn.ladder）', () => {
  const rows = cnLadderRows(POOLS)

  it('按档从高到低；档内先封住的按首封时间，再没接上的按涨跌幅；没接上的写明炸板、跌停、没涨停', () => {
    expect(rows.map((row) => [row.tier, row.symbol, row.status])).toEqual([
      [4, 'E', 'missed'],
      [3, 'A', 'sealed'],
      [2, 'B', 'sealed'],
      [2, 'C', 'broken'],
      [2, 'D', 'limitDown'],
      [1, 'G', 'sealed'],
      [1, 'F', 'sealed'],
    ])
  })

  it('每行带所在档的晋级 k/n；首板没有晋级', () => {
    const tier = (value: number) => rows.find((row) => row.tier === value)!
    expect([tier(4).tierCount, tier(4).tierPromoted, tier(4).tierCandidates]).toEqual([0, 0, 1])
    expect([tier(3).tierCount, tier(3).tierPromoted, tier(3).tierCandidates]).toEqual([1, 1, 1])
    expect([tier(2).tierCount, tier(2).tierPromoted, tier(2).tierCandidates]).toEqual([1, 1, 3])
    expect([tier(1).tierCount, tier(1).tierPromoted, tier(1).tierCandidates]).toEqual([2, null, null])
  })

  it('列和标准定义一一对上', () => {
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(CN_LADDER.fields.map((field) => field.name).sort())
  })
})

describe('市场情绪（cn.sentiment）', () => {
  const row = cnSentimentRow('2026-10-22', POOLS)

  it('计数、封板率、最高板、晋级率、昨日涨停今日表现', () => {
    expect(row).toMatchObject({
      date: '2026-10-22',
      limitUp: 4,
      limitDown: 1,
      broken: 2,
      sealRate: (4 / 6) * 100,
      maxStreak: 3,
      tier2Plus: 2,
      promote1to2: (1 / 3) * 100,
      promote2to3: 100,
      promote3plus: 0,
      prevLimitUpChange: (10 + 10 + 4 - 10 + 1.5) / 5,
      prevLimitUpRedRate: (4 / 5) * 100,
    })
  })

  it('只有四池时只给投机分（TSP 区间：涨停 5–90、封板率 30–85、最高板 1–8、2 板以上 0–30），总分为空', () => {
    // 4 家 → 0；66.67% → 67；3 板 → 29；2 只 → 7。0×0.25 + 67×0.35 + 29×0.25 + 7×0.15 = 31.95 → 32。
    expect(row.speculationScore).toBe(32)
    expect(row.emotionScore).toBeNull()
    expect(row.emotionLabel).toBeNull()
  })

  it('昨天没有的档，晋级率是空，不是 0；空池的封板率是空', () => {
    const empty = cnSentimentRow('2026-10-22', { limitUp: [], broken: [], limitDown: [], prevLimitUp: [] })
    expect([empty.promote1to2, empty.sealRate, empty.prevLimitUpChange]).toEqual([null, null, null])
    expect(Object.keys(row).sort()).toEqual(CN_SENTIMENT.fields.map((field) => field.name).sort())
  })
})
