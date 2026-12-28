// SPDX-License-Identifier: AGPL-3.0-only
// 竞价评分与 TSP 竞价扫描的金样例（#2762）：cn-auction-score.vectors.json 由 scripts/vectors/cn_auction_score.py 独立算出
// （TSP 部分照 auction_scan 的口径重写，评分部分照 #2762 正文的口径表手写），这里逐位对上。改了口径先改票、改 Python，再重跑生成。
import { describe, expect, it } from 'vite-plus/test'
import {
  auctionBaseOf,
  DEFAULT_AUCTION_RULES,
  parseAuctionRules,
  ruleExpression,
  ruleHolds,
  scoreAuction,
  scoreAuctionRow,
  tspAuctionScan,
  type AuctionBase,
  type AuctionInput,
  type AuctionRules,
} from './cn-auction-score'
import vectors from './cn-auction-score.vectors.json'

/** 同 Python 的 merged：顶层的 weights、tiers、flags 按键覆盖，其余整项换。 */
function merged(change: Record<string, unknown> | null): AuctionRules {
  const base = structuredClone(DEFAULT_AUCTION_RULES) as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(change ?? {})) {
    base[key] =
      ['weights', 'tiers', 'flags'].includes(key) && typeof value === 'object'
        ? { ...(base[key] as object), ...(value as object) }
        : value
  }
  return parseAuctionRules(base)
}

describe('TSP 竞价扫描的对照实现', () => {
  it.each(vectors.tsp)('$note', ({ snapshot, volMa5, expect: wanted }) => {
    expect(tspAuctionScan(snapshot, volMa5)).toEqual(wanted)
  })
})

describe('竞价评分（#2762 的口径）', () => {
  it.each(vectors.score)('$note', ({ date, row, base, rules, expect: wanted }) => {
    const result = scoreAuctionRow(
      row as AuctionInput,
      (base ?? undefined) as AuctionBase | undefined,
      merged(rules as Record<string, unknown> | null),
      date,
    )
    expect(result.limitPercent).toBe(wanted.limitPercent)
    expect(result.gapRel).toBe(wanted.gapRel)
    expect(result.amountRatio).toBe(wanted.amountRatio)
    expect(result.lateShare).toBe(wanted.lateShare)
    expect(result.prevStreak).toBe(wanted.prevStreak)
    // 归一里有 log10：Python 与 V8 的 log10 末位可能差一个 ulp，比到 12 位；分数取两位以后逐位相等。
    for (const part of result.parts) {
      const norm = wanted.norms[part.factor]
      if (norm === null) expect(part.norm).toBeNull()
      else expect(part.norm).toBeCloseTo(norm, 12)
    }
    expect(result.score).toBe(wanted.score)
    expect(result.coverage).toBe(wanted.coverage)
    expect(result.tier).toBe(wanted.tier)
    expect(result.limitUp).toBe(wanted.limitUp)
    expect(result.flags).toEqual(wanted.flags)
  })

  const byNote = (prefix: string) => vectors.score.find((item) => item.note.startsWith(prefix))!

  it('各项贡献的分加起来就是总分；缺的项写原因', () => {
    const row = byNote('没有基准的老股').row as AuctionInput
    const result = scoreAuctionRow(row, undefined, DEFAULT_AUCTION_RULES, '2026-12-07')
    expect(result.parts.map((part) => part.missing)).toEqual([null, 'noBase', null, 'noBase'])
    const sum = result.parts.reduce((total, part) => total + (part.points ?? 0), 0)
    expect(Math.round(sum * 100) / 100).toBe(result.score)
    const short = scoreAuctionRow(
      byNote('基准里五天凑不齐').row as AuctionInput,
      byNote('基准里五天凑不齐').base as AuctionBase,
      DEFAULT_AUCTION_RULES,
      '2026-12-07',
    )
    expect(short.parts.map((part) => part.missing)).toEqual([null, 'shortHistory', null, null])
  })

  it('新股上市初期不设涨跌幅（Codex 审查 #2765）：简称带 N / C，或基准给的上市日在 5 个交易日内；高开项缺、不标竞价涨停', () => {
    const row = (name: string): AuctionInput => ({
      symbol: '301009.XSHE',
      name,
      price: 36,
      changePercent: 0.2,
      amount: 5e7,
      lateAmount: 2e7,
    })
    const base = (listedOn: string | null): AuctionBase => ({ prevClose: 30, avgAmount5: 2e8, prevStreak: 0, listedOn })
    for (const [name, listedOn] of [
      ['N新股', null],
      ['C次新', null],
      ['次新三日', '2026-12-03'],
    ] as const) {
      const result = scoreAuctionRow(row(name), base(listedOn), DEFAULT_AUCTION_RULES, '2026-12-07')
      expect(result.limitPercent, name).toBeNull()
      expect(result.limitUp, name).toBe(false)
      expect(result.parts[0].missing, name).toBe('noLimit')
    }
    // 上市满 5 个交易日、简称已去掉前缀：20%，涨 20% 是涨停；拉丁字母开头的简称（CN 开头）不当成新股前缀。
    expect(scoreAuctionRow(row('次新七日'), base('2026-11-27'), DEFAULT_AUCTION_RULES, '2026-12-07').limitUp).toBe(true)
    expect(scoreAuctionRow(row('CNC股份'), base(null), DEFAULT_AUCTION_RULES, '2026-12-07').limitPercent).toBe(0.2)
  })

  it('除权除息日按当天的参考价判涨停，不拿基准里 D−1 的收盘（Codex 审查 #2765）', () => {
    const row: AuctionInput = {
      symbol: '600020.XSHG',
      name: '除权股',
      price: 5.5,
      changePercent: 0.1,
      amount: 3e7,
      lateAmount: 1e7,
    }
    const base: AuctionBase = { prevClose: 10, avgAmount5: 1e8, prevStreak: 0 }
    expect(scoreAuctionRow(row, base, DEFAULT_AUCTION_RULES, '2026-12-07').limitUp).toBe(true)
    // 反推的参考价要跟上游涨幅对得上：5.49（差一分）不是涨停；涨幅缺时才退回 D−1 收盘。
    expect(
      scoreAuctionRow({ ...row, price: 5.49, changePercent: 0.098 }, base, DEFAULT_AUCTION_RULES, '2026-12-07').limitUp,
    ).toBe(false)
    expect(
      scoreAuctionRow({ ...row, price: 11, changePercent: null }, base, DEFAULT_AUCTION_RULES, '2026-12-07').limitUp,
    ).toBe(true)
  })

  it('没有竞价成交的放进 idle，不悄悄丢；其余按分从高到低', () => {
    const rows: AuctionInput[] = [
      { symbol: '600100.XSHG', name: '停牌股', price: null, changePercent: null, amount: 0, lateAmount: null },
      vectors.score[1].row as AuctionInput,
      vectors.score[2].row as AuctionInput,
      { symbol: '600101.XSHG', name: '没撮合', price: 10, changePercent: 0, amount: 0, lateAmount: 0 },
    ]
    const bases = new Map<string, AuctionBase>([
      [vectors.score[1].row.symbol, vectors.score[1].base as AuctionBase],
      [vectors.score[2].row.symbol, vectors.score[2].base as AuctionBase],
    ])
    const { scored, idle } = scoreAuction(rows, bases, DEFAULT_AUCTION_RULES, '2026-12-07')
    expect(idle.map((item) => item.name)).toEqual(['停牌股', '没撮合'])
    expect(scored.map((item) => item.symbol)).toEqual(['603003.XSHG', '600002.XSHG'])
  })
})

describe('规则', () => {
  it('文字形式是 transform 里能用的表达式；「<」与非正门槛先要求有数', () => {
    expect(ruleExpression(DEFAULT_AUCTION_RULES.flags.highOpen)).toBe('datum.changePercent >= 0.05')
    expect(ruleExpression(DEFAULT_AUCTION_RULES.flags.surge)).toBe(
      'datum.changePercent >= 0.05 && datum.amountRatio >= 10',
    )
    expect(ruleExpression({ enabled: true, conditions: [{ field: 'lateShare', op: '<', value: 0.2 }] })).toBe(
      'isValid(datum.lateShare) && datum.lateShare < 0.2',
    )
  })

  it('缺数的条件判不满足；关掉的规则不亮', () => {
    const rule = { enabled: true, conditions: [{ field: 'amountRatio', op: '<', value: 3 }] } as const
    const row = { changePercent: 0.01, gapRel: 0.1, amountRatio: null, lateShare: 0.2, prevStreak: 0, score: 10 }
    expect(ruleHolds({ ...rule, conditions: [...rule.conditions] }, row)).toBe(false)
    expect(ruleHolds({ ...rule, conditions: [...rule.conditions] }, { ...row, amountRatio: 2 })).toBe(true)
    expect(
      ruleHolds({ ...DEFAULT_AUCTION_RULES.flags.highOpen, enabled: false }, { ...row, changePercent: 0.09 }),
    ).toBe(false)
  })

  it('读存档：坏的与越界的用默认或夹住，四档夹成从高到低', () => {
    expect(parseAuctionRules('')).toBe(DEFAULT_AUCTION_RULES)
    expect(parseAuctionRules('{oops')).toBe(DEFAULT_AUCTION_RULES)
    const rules = parseAuctionRules(
      JSON.stringify({
        weights: { gap: 500, ratio: -3, late: 'x' },
        ratioFull: 0.5,
        tiers: { strong: 40, firm: 60, watch: 80 },
        flags: { highOpen: { enabled: false, conditions: [{ field: 'nope', op: '>=', value: 1 }] } },
      }),
    )
    expect(rules.weights).toEqual({ gap: 100, ratio: 0, late: 25, relay: 25 })
    expect(rules.ratioFull).toBe(1.5)
    expect(rules.tiers).toEqual({ strong: 40, firm: 40, watch: 40 })
    expect(rules.flags.highOpen).toEqual({
      enabled: false,
      conditions: DEFAULT_AUCTION_RULES.flags.highOpen.conditions,
    })
  })
})

describe('竞价基准', () => {
  const day = (close: number | null, amount: number | null) => ({ close, amount })

  it('五天都有成交额才有日均；前收盘与昨日成交额取最后一天', () => {
    const days = [day(9, 1e8), day(9.5, 2e8), day(9.8, 3e8), day(10, 4e8), day(10.2, 5e8)]
    expect(auctionBaseOf(days, 2)).toEqual({
      prevClose: 10.2,
      prevAmount: 5e8,
      avgAmount5: 3e8,
      prevStreak: 2,
      listedOn: null,
    })
    expect(
      auctionBaseOf(
        [day(1, 1e8), ...days.slice(1)].map((item, i) => (i === 2 ? day(9.8, null) : item)),
        0,
      ).avgAmount5,
    ).toBeNull()
    expect(auctionBaseOf(days.slice(2), 0).avgAmount5).toBeNull()
    expect(auctionBaseOf([...days.slice(0, 4), day(null, null)], null)).toEqual({
      prevClose: null,
      prevAmount: null,
      avgAmount5: null,
      prevStreak: null,
      listedOn: null,
    })
  })
})

describe('抢筹判不了时不进总分（#3182）', () => {
  it('lateAmount 是 null：抢筹项缺、覆盖扣掉它的权重，分数按其余三项归一', () => {
    const row = {
      symbol: '600001.XSHG',
      name: 'A',
      board: 'main',
      price: 10.5,
      changePercent: 0.05,
      amount: 1e8,
      lateAmount: null,
    }
    const result = scoreAuctionRow(
      row,
      { prevClose: 10, avgAmount5: 1e9, prevStreak: 1 },
      DEFAULT_AUCTION_RULES,
      '2026-09-30',
    )
    const late = result.parts.find((part) => part.factor === 'late')!
    expect(late).toMatchObject({ missing: 'noLate', points: null })
    const total = Object.values(DEFAULT_AUCTION_RULES.weights).reduce((sum, weight) => sum + weight, 0)
    expect(result.coverage).toBeCloseTo((total - DEFAULT_AUCTION_RULES.weights.late) / total)
  })
})
