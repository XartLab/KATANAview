// SPDX-License-Identifier: AGPL-3.0-only
// 连板梯队与市场情绪（#631）的金样例：一小份手写的四池，期望值逐项手算。
import { describe, expect, it } from 'vite-plus/test'
import {
  cnLadderRows,
  cnMarketMetrics,
  cnSentimentRow,
  parseSpark,
  type CnMarket,
  type CnPools,
  unknownStreaks,
} from './cn-pools-derived'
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
    expect([row.indexScore, row.profitScore, row.moneyScore, row.resilienceScore, row.mainlineScore]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ])
    expect(row.emotionScore).toBeNull()
    expect(row.emotionLabel).toBeNull()
  })

  // 全市场行情：四只在交易的票（+6、+1、−4、+1），一只停牌、一只没取到行情（都不算）；四只核心指数平均 +0.75%；
  // 概念里「昨日涨停」不是题材、不算，主线取 AI（+4%，成分 3 只）、X、Bank。
  const quote = (changePercent: number | null, volume: number | null, volumeRatio: number | null) => ({
    symbol: 'x',
    changePercent,
    volume,
    volumeRatio,
  })
  const board = (name: string, changePercent: number, members: number) => ({
    name,
    changePercent,
    members,
  })
  const MARKET: CnMarket = {
    snapshot: [
      quote(6, 100, 2),
      quote(1, 100, 1),
      quote(-4, 100, 0.8),
      quote(1, 100, 1.2),
      quote(0, 0, 1),
      quote(null, null, null),
    ],
    indices: [
      { symbol: '000001.XSHG', changePercent: 1 },
      { symbol: '399001.XSHE', changePercent: 0.5 },
      { symbol: '399006.XSHE', changePercent: -0.5 },
      { symbol: '000688.XSHG', changePercent: 2 },
      { symbol: '000300.XSHG', changePercent: 9 },
    ],
    concepts: [board('昨日涨停', 8, 4), board('AI', 4, 3), board('X', 1, 1)],
    industries: [board('Bank', 2, 2)],
  }

  it('全市场行情 → TSP 的指标：停牌与没行情的不算，平均与中位是小数，主线不取属性类板块', () => {
    expect(cnMarketMetrics(MARKET)).toEqual({
      up_pct: 75,
      down_pct: 25,
      avg_pct: 0.01,
      median_pct: 0.01,
      strong_diff_pct: 0,
      strong_down_pct: 25,
      avg_vol_ratio: 1.25,
      high_vol_pct: 25,
      mainline_avg: 0.04,
      mainline_cover_pct: 75,
      avg_index_pct: 0.75,
    })
    // 没有的行情不给默认值：只有指数时只有指数一项。
    expect(cnMarketMetrics({ snapshot: [], indices: MARKET.indices, concepts: [], industries: [] })).toEqual({
      avg_index_pct: 0.75,
    })
  })

  it('给了全市场行情：六个维度各有分，总分是六维平均，档位照 TSP 的阈值', () => {
    const full = cnSentimentRow('2026-10-22', POOLS, { market: MARKET })
    // 指数 0.75 在 −2.5..2.5 → 65。赚钱：92×0.45 + 75×0.25 + 75×0.2 + 50×0.1 = 80.15 → 80。资金：54×0.7 + 100×0.3 = 67.8 → 68。
    // 抗跌（逆向）：8×0.55 + 100×0.45 = 49.4 → 49，100 − 49 = 51。主线两项都顶格 → 100。总分 (65+80+68+32+51+100) ÷ 6 = 66。
    expect(full).toMatchObject({
      indexScore: 65,
      profitScore: 80,
      moneyScore: 68,
      speculationScore: 32,
      resilienceScore: 51,
      mainlineScore: 100,
      emotionScore: 66,
      emotionLabel: 'warm',
    })
    expect(Object.keys(full).sort()).toEqual(CN_SENTIMENT.fields.map((field) => field.name).sort())
  })

  it('行情缺一块（没有板块）：那个维度是空，总分也是空', () => {
    const partial = cnSentimentRow('2026-10-22', POOLS, { market: { ...MARKET, concepts: [], industries: [] } })
    expect(partial).toMatchObject({ indexScore: 65, mainlineScore: null, emotionScore: null, emotionLabel: null })
  })

  it('连板数上游没给：按另一天的推出来，跟不缺时一样，不当 0 板', () => {
    const lost = (rows: CnPools['limitUp'], symbol: string, key: string) =>
      rows.map((item) => (item.symbol === symbol ? { ...item, [key]: null } : item))
    for (const pools of [
      { ...POOLS, limitUp: lost(POOLS.limitUp, 'A', 'streak') },
      { ...POOLS, limitUp: lost(POOLS.limitUp, 'F', 'streak') },
      { ...POOLS, prevLimitUp: lost(POOLS.prevLimitUp, 'A', 'prevStreak') },
    ]) {
      expect(cnSentimentRow('2026-10-22', pools)).toEqual(row)
      expect(cnLadderRows(pools)).toEqual(cnLadderRows(POOLS))
      expect(unknownStreaks(pools)).toBe(0)
    }
  })

  it('两天都推不出来的不算进晋级率和最高板，只数报出去；一只都不知道时是空，不是 0', () => {
    const none = {
      ...POOLS,
      limitUp: POOLS.limitUp.map((item) => (item.symbol === 'A' ? { ...item, streak: null } : item)),
      prevLimitUp: POOLS.prevLimitUp.map((item) => (item.symbol === 'A' ? { ...item, prevStreak: null } : item)),
    }
    expect(unknownStreaks(none)).toBe(1)
    expect(cnSentimentRow('2026-10-22', none)).toMatchObject({
      maxStreak: 2,
      promote1to2: (1 / 3) * 100,
      promote2to3: null,
    })
    const only = { limitUp: [{ symbol: 'A', streak: null }], broken: [], limitDown: [], prevLimitUp: [] }
    expect(cnSentimentRow('2026-10-22', only)).toMatchObject({ maxStreak: null, tier2Plus: null })
  })

  it('昨天没有的档，晋级率是空，不是 0；空池的封板率是空', () => {
    const empty = cnSentimentRow('2026-10-22', { limitUp: [], broken: [], limitDown: [], prevLimitUp: [] })
    expect([empty.promote1to2, empty.sealRate, empty.prevLimitUpChange]).toEqual([null, null, null])
    expect(Object.keys(row).sort()).toEqual(CN_SENTIMENT.fields.map((field) => field.name).sort())
  })
})

describe('梯队的题材与分时小图（#2463）', () => {
  it('按代码带上；没给、或这只票不在里面的是 null；分时少于两个点不算', () => {
    const plain = cnLadderRows(POOLS)
    expect(plain.every((row) => row.theme === null && row.spark === null)).toBe(true)
    const [first, second] = plain.map((row) => String(row.symbol))
    const rows = cnLadderRows(POOLS, {
      themes: new Map([[first!, 'Theme A']]),
      sparks: new Map([
        [first!, [0, 1.5, 3]],
        [second!, [1]],
      ]),
    })
    expect(rows[0]).toMatchObject({ theme: 'Theme A', spark: '[0,1.5,3]' })
    expect(rows[1]).toMatchObject({ theme: null, spark: null })
    // 别的列不因为多带两样而变。
    expect(rows.map(({ theme: _theme, spark: _spark, ...rest }) => rest)).toEqual(
      plain.map(({ theme: _theme, spark: _spark, ...rest }) => rest),
    )
  })

  it('池子明细用的列（#2465）：涨停原因按代码带，成交额、流通市值、换手、末封从池子的行原样带；行的列与数据集定义对得上', () => {
    const plain = cnLadderRows(POOLS)
    const first = String(plain[0]!.symbol)
    const rows = cnLadderRows(POOLS, { reasons: new Map([[first, 'Theme A+Theme B']]) })
    expect(rows[0]!.reason).toBe('Theme A+Theme B')
    expect(rows.slice(1).every((row) => row.reason === null)).toBe(true)
    const source = [...POOLS.limitUp, ...POOLS.prevLimitUp]
    for (const row of rows) {
      const from = source.find((item) => item.symbol === row.symbol)!
      expect([row.amount, row.floatMarketCap, row.turnoverRate]).toEqual([
        from.amount ?? null,
        from.floatMarketCap ?? null,
        from.turnoverRate ?? null,
      ])
      if (row.status !== 'sealed') expect(row.lastSealedAt).toBeNull()
    }
    expect(Object.keys(rows[0]!).sort()).toEqual(CN_LADDER.fields.map((field) => field.name).sort())
  })

  it('spark 列的文字读回一列数；不是数字数组的回空', () => {
    expect(parseSpark('[0,1.5,3]')).toEqual([0, 1.5, 3])
    expect(parseSpark('[0,"x"]')).toEqual([])
    expect(parseSpark('{}')).toEqual([])
    expect(parseSpark(null)).toEqual([])
    expect(parseSpark('nope')).toEqual([])
  })
})
