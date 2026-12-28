// SPDX-License-Identifier: AGPL-3.0-only
import {
  DEFAULT_AUCTION_RULES,
  ruleExpression,
  ruleHolds,
  type AuctionFlagRule,
} from '@katanaview/market/cn-auction-score'
import { describe, expect, it } from 'vite-plus/test'
import { checkExpression } from './expression'
import { unavailable } from './format'
import { runTransform } from './vega/run-transform'
import {
  auctionModel,
  filterScored,
  groupScored,
  minScoreParam,
  parseSaved,
  SAVED_MAX,
  withSaved,
} from './auction-score-model'

// 竞价评分件的模型（#2762）：两张表对上、基准对不上日子时不用、按最低分与档位筛、分组；规则的文字形式经真的 Vega 数据流判，跟纯函数判的一样。

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+08:00`)
const auctionTable = (rows: Record<string, unknown>[], date = '2026-09-30') => ({
  dataset: 'cn.auction',
  asOf: at(date, '09:25'),
  availableAt: at(date, '09:26'),
  fields: [],
  rows,
})
const baseTable = (rows: Record<string, unknown>[], prev = '2026-09-29') => ({
  dataset: 'cn.auctionBase',
  asOf: at(prev, '15:00'),
  availableAt: at(prev, '15:30'),
  fields: [],
  rows,
})
const ROWS = [
  { symbol: '605901.XSHG', name: '一字', price: 11, changePercent: 0.1, amount: 6e8, lateAmount: 4e8 },
  { symbol: '605903.XSHG', name: '五点', price: 10.5, changePercent: 0.05, amount: 2e7, lateAmount: 8e6 },
  { symbol: '605907.XSHG', name: '低开', price: 10.78, changePercent: -0.02, amount: 2e6, lateAmount: 4e5 },
  { symbol: '605910.XSHG', name: '停牌', price: null, changePercent: null, amount: 0, lateAmount: null },
]
const BASES = [
  { symbol: '605901.XSHG', prevClose: 10, avgAmount5: 3e8, prevStreak: 3 },
  { symbol: '605903.XSHG', prevClose: 10, avgAmount5: 1e8, prevStreak: 0 },
  { symbol: '605907.XSHG', prevClose: 11, avgAmount5: 2.4e9, prevStreak: 0 },
]

describe('竞价评分件的模型', () => {
  it('全市场竞价金额都是 0（撮合结果没到）：不打分，也不把每只记成无竞价成交', () => {
    const rows = ROWS.map((row) => ({ ...row, amount: 0 }))
    const model = auctionModel(auctionTable(rows), baseTable(BASES), DEFAULT_AUCTION_RULES)
    expect(model).toMatchObject({ matched: false, scored: [], idle: [] })
    expect(auctionModel(auctionTable(ROWS), baseTable(BASES), DEFAULT_AUCTION_RULES).matched).toBe(true)
  })

  it('两张表按品种对上：各档家数、无竞价成交单列', () => {
    const model = auctionModel(auctionTable(ROWS), baseTable(BASES), DEFAULT_AUCTION_RULES)
    expect(model.date).toBe('2026-09-30')
    expect(model.scored.map((row) => [row.symbol, row.tier])).toEqual([
      ['605901.XSHG', 'strong'],
      ['605903.XSHG', 'firm'],
      ['605907.XSHG', 'weak'],
    ])
    expect(model.counts).toEqual({ strong: 1, firm: 1, watch: 0, weak: 1, thin: 0 })
    expect(model.idle.map((row) => row.name)).toEqual(['停牌'])
  })

  it('基准的日子对不上竞价那天的上一个交易日：不用它，额比与接力两项缺', () => {
    const model = auctionModel(auctionTable(ROWS), baseTable(BASES, '2026-09-28'), DEFAULT_AUCTION_RULES)
    expect(model.baseMismatch).toBe(true)
    expect(model.scored[0].parts.map((part) => part.missing)).toEqual([null, 'noBase', null, 'noBase'])
  })

  it('基准带上市日：上市第 3 个交易日、简称不带新股前缀的也按不设涨跌幅算，不标竞价涨停', () => {
    const fresh = {
      symbol: '301901.XSHE',
      name: '模拟次新',
      price: 36,
      changePercent: 0.2,
      amount: 1e8,
      lateAmount: 5e7,
    }
    const base = { symbol: '301901.XSHE', prevClose: 30, avgAmount5: null, prevStreak: null, listedOn: '2026-09-28' }
    const [row] = auctionModel(auctionTable([fresh]), baseTable([base]), DEFAULT_AUCTION_RULES).scored
    expect(row.limitPercent).toBeNull()
    expect(row.limitUp).toBe(false)
    expect(row.parts[0].missing).toBe('noLimit')
  })

  it('竞价表取不到：写原因，不打分', () => {
    const reason = unavailable('没存竞价快照')
    const model = auctionModel(reason, baseTable(BASES), DEFAULT_AUCTION_RULES)
    expect(model.reason).toBe(reason.unavailable)
    expect(model.scored).toEqual([])
  })

  it('最低分与档位筛；分组四档在前、数据不足最后，空组不出', () => {
    const { scored } = auctionModel(auctionTable(ROWS), baseTable(BASES), DEFAULT_AUCTION_RULES)
    expect(filterScored(scored, { minScore: 50, tier: null }).map((row) => row.name)).toEqual(['一字', '五点'])
    expect(filterScored(scored, { minScore: 0, tier: 'weak' }).map((row) => row.name)).toEqual(['低开'])
    expect(groupScored(scored).map((group) => group.tier)).toEqual(['strong', 'firm', 'weak'])
    expect([minScoreParam('62.4'), minScoreParam(-3), minScoreParam('x'), minScoreParam(400)]).toEqual([62, 0, 0, 100])
  })

  it('另存：同名换掉放最后，超出上限挤掉最早的；坏的存档丢掉', () => {
    let saved = parseSaved('')
    for (let index = 0; index < SAVED_MAX + 2; index++) saved = withSaved(saved, `规则${index}`, DEFAULT_AUCTION_RULES)
    expect(saved).toHaveLength(SAVED_MAX)
    expect(saved[0].name).toBe('规则2')
    saved = withSaved(saved, '规则5', DEFAULT_AUCTION_RULES)
    expect(saved.at(-1)?.name).toBe('规则5')
    expect(parseSaved(JSON.stringify([{ name: '', rules: {} }, { name: 'ok', rules: {} }, 3]))).toEqual([
      { name: 'ok', rules: {} },
    ])
  })
})

describe('规则的文字形式与纯函数判得一样（经真的 Vega 数据流）', () => {
  const { scored } = auctionModel(auctionTable(ROWS), baseTable(BASES), DEFAULT_AUCTION_RULES)
  // 缺数的行也要有：新股没有基准，额比是 null。
  const rows = [...scored, ...auctionModel(auctionTable(ROWS), baseTable([]), DEFAULT_AUCTION_RULES).scored].map(
    (row) => ({
      changePercent: row.changePercent,
      gapRel: row.gapRel,
      amountRatio: row.amountRatio,
      lateShare: row.lateShare,
      prevStreak: row.prevStreak,
      score: row.score,
    }),
  )
  const rules: [string, AuctionFlagRule][] = [
    ['高开波动（默认）', DEFAULT_AUCTION_RULES.flags.highOpen],
    ['放量高开（默认）', DEFAULT_AUCTION_RULES.flags.surge],
    ['额比 < 30（缺数不算满足）', { enabled: true, conditions: [{ field: 'amountRatio', op: '<', value: 30 }] }],
    ['高开占涨跌幅 ≥ 0.5', { enabled: true, conditions: [{ field: 'gapRel', op: '>=', value: 0.5 }] }],
    ['竞价涨幅 > −0.01', { enabled: true, conditions: [{ field: 'changePercent', op: '>', value: -0.01 }] }],
  ]

  it.each(rules)('%s', async (_name, rule) => {
    const expression = ruleExpression(rule)
    expect(checkExpression(expression)).toEqual([])
    const viaVega = await runTransform(rows, [{ filter: expression }])
    const viaPure = rows.filter((row) => ruleHolds(rule, row))
    expect(viaVega.rows.length).toBe(viaPure.length)
    expect(viaVega.rows.map((row) => row.amountRatio)).toEqual(viaPure.map((row) => row.amountRatio))
    expect(viaPure.length).toBeGreaterThan(0)
  })
})
