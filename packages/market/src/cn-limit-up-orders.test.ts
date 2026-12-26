// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { limitUpChanges, limitUpPremium, limitUpPrice, pickLimitUps } from './cn-limit-up-orders'
import { limitUpRuleSchema, type LimitUpRule } from './wire/limit-up'
import { roleAllows, TRADING_OPS, type TradingOpName } from './wire/trading'

const at = (clock: string) => Date.parse(`2026-12-25T${clock}:00+08:00`)
const queue = (patch: Partial<LimitUpRule> = {}): LimitUpRule => ({
  id: 'r1',
  name: '规则',
  enabled: true,
  mode: 'queue',
  streakMin: null,
  streakMax: null,
  sealRatioMin: null,
  sealedFrom: null,
  sealedTo: null,
  breaksMax: null,
  gapMax: null,
  themes: [],
  excludeSt: false,
  excludeWide: false,
  ticketCash: '20000',
  addPercent: null,
  maxDrafts: 5,
  ...patch,
})
const sweep = (patch: Partial<LimitUpRule> = {}) => queue({ mode: 'sweep', addPercent: 0.5, ...patch })
const sealed = (symbol: string, patch = {}) => ({
  symbol,
  name: symbol,
  streak: 1,
  sealAmount: 3e7,
  floatMarketCap: 1e9,
  firstSealedAt: at('09:40'),
  breaks: 0,
  ...patch,
})
const pick = (rule: LimitUpRule, main: object[], today: object[] = [], previous: object[] = []) =>
  pickLimitUps(rule, { main, today, previous } as never)

describe('打板选票', () => {
  it('没设条件：封着的都入选，理由写「封着」；按首封早的在前', () => {
    const { picks } = pick(queue(), [sealed('600001.XSHG', { firstSealedAt: at('10:00') }), sealed('600002.XSHG')])
    expect(picks.map((item) => item.symbol)).toEqual(['600002.XSHG', '600001.XSHG'])
    expect(picks[0]!.reasons).toEqual([{ kind: 'scope', value: 'queue' }])
  })

  it('几板、封单占流通、首封时刻、炸板次数都写明实际值与门槛，边界算在内', () => {
    const rule = queue({
      streakMin: 2,
      streakMax: 3,
      sealRatioMin: 3,
      sealedFrom: '09:30',
      sealedTo: '09:40',
      breaksMax: 1,
    })
    const { picks, missing } = pick(rule, [
      sealed('600001.XSHG', { streak: 2, breaks: 1 }),
      sealed('600002.XSHG', { streak: 1 }),
      sealed('600003.XSHG', { streak: 4 }),
      sealed('600004.XSHG', { streak: 2, sealAmount: 2.9e7 }),
      sealed('600005.XSHG', { streak: 2, firstSealedAt: at('09:41') }),
      sealed('600006.XSHG', { streak: 2, breaks: 2 }),
    ])
    expect(missing).toBe(0)
    expect(picks).toEqual([
      {
        symbol: '600001.XSHG',
        name: '600001.XSHG',
        reasons: [
          { kind: 'streak', value: 2, min: 2, max: 3 },
          { kind: 'sealRatio', value: 3, min: 3 },
          { kind: 'firstSealed', value: at('09:40'), from: '09:30', to: '09:40' },
          { kind: 'breaks', value: 1, max: 1 },
        ],
      },
    ])
  })

  it('设了条件却缺那个数：不选、计进缺数；别的条件已经不符合的不计', () => {
    const rule = queue({ streakMin: 1, sealRatioMin: 1 })
    const { picks, missing } = pick(rule, [
      sealed('600001.XSHG', { sealAmount: null }),
      sealed('600002.XSHG', { sealAmount: null, streak: 0 }),
    ])
    expect(picks).toEqual([])
    expect(missing).toBe(1)
  })

  it('扫板只看还没封住的；几板是昨天的板数加一，昨天的没取到算缺数', () => {
    const near = (symbol: string, gap: number, prevStreak: number | null) => ({ symbol, name: symbol, gap, prevStreak })
    const { picks, missing } = pick(sweep({ gapMax: 1, streakMin: 2 }), [
      near('600001.XSHG', 0, 1),
      near('600002.XSHG', 0.9, 1),
      near('600003.XSHG', 0.4, 2),
      near('600004.XSHG', 1.2, 1),
      near('600005.XSHG', 0.2, null),
    ])
    expect(picks.map((item) => item.symbol)).toEqual(['600003.XSHG', '600002.XSHG'])
    expect(picks[1]!.reasons[0]).toEqual({ kind: 'streak', value: 2, min: 2, max: null })
    expect(missing).toBe(1)
  })

  it('剔除 ST 与涨跌幅 20%、30% 的', () => {
    const rows = [
      sealed('600001.XSHG', { name: 'ST甲' }),
      sealed('600002.XSHG', { name: '*ST乙' }),
      sealed('300001.XSHE'),
      sealed('688001.XSHG'),
      sealed('920001.BJSE'),
      sealed('000001.XSHE'),
    ]
    expect(pick(queue({ excludeSt: true, excludeWide: true }), rows).picks.map((item) => item.symbol)).toEqual([
      '000001.XSHE',
    ])
    expect(pick(queue(), rows).picks).toHaveLength(6)
  })

  it('题材按涨停原因认：今天涨停的看今天的，没涨停的看前一个交易日的，都没有的算缺数', () => {
    const near = (symbol: string) => ({ symbol, name: symbol, gap: 0.5, prevStreak: 0 })
    const { picks, missing } = pick(
      sweep({ themes: ['机器人'] }),
      [near('600001.XSHG'), near('600002.XSHG'), near('600003.XSHG')],
      [{ symbol: '600002.XSHG', reasons: '机器人+汽车' }],
      [
        { symbol: '600001.XSHG', reasons: '机器人' },
        { symbol: '600002.XSHG', reasons: '白酒' },
      ],
    )
    expect(picks.map((item) => item.symbol)).toEqual(['600001.XSHG', '600002.XSHG'])
    expect(missing).toBe(1)
  })
})

describe('打板出价与核对', () => {
  it('排板是涨停价；扫板加价后向上取到分，不超过涨停价', () => {
    expect(limitUpPrice(queue(), 10.5, 11, 0.01)).toBe(11)
    expect(limitUpPrice(sweep({ addPercent: 0.5 }), 10.5, 11, 0.01)).toBe(10.56)
    expect(limitUpPrice(sweep({ addPercent: 0 }), 10.5, 11, 0.01)).toBe(10.5)
    expect(limitUpPrice(sweep({ addPercent: 10 }), 10.5, 11, 0.01)).toBe(11)
  })

  const base = {
    quote: { last: '11', limitUp: '11', limitDown: '9', sealed: true, at: 1 },
    ticket: { price: '11', qty: '100', cash: '1105', fees: '5', lotMin: 100, lotStep: 100, settlement: 'T+1' as const },
    picked: true,
  }
  it('只有收行情的时刻不同不算变；开板、价、量、费用、不再符合规则都算', () => {
    expect(limitUpChanges(base, { ...base, quote: { ...base.quote, at: 9 } })).toEqual([])
    expect(limitUpChanges(base, { ...base, quote: { ...base.quote, last: '10.9', sealed: false } })).toEqual(['sealed'])
    expect(limitUpChanges(base, { ...base, ticket: { ...base.ticket, price: '10.9', qty: '200' } })).toEqual([
      'price',
      'qty',
    ])
    expect(limitUpChanges(base, { ...base, ticket: { ...base.ticket, cash: '1106' } })).toEqual(['cash'])
    expect(limitUpChanges(base, { ...base, picked: false })).toEqual(['unpicked'])
  })

  it('溢价是相对成交均价的涨跌', () => {
    expect(limitUpPremium('11.55', '11')).toBeCloseTo(5)
  })
})

describe('打板的线路约定', () => {
  it('limitup.* 全部只给界面角色', () => {
    const ops = Object.keys(TRADING_OPS).filter((op) => op.startsWith('limitup.')) as TradingOpName[]
    expect(ops).toHaveLength(8)
    for (const op of ops) {
      expect(roleAllows('ui', op)).toBe(true)
      expect(roleAllows('agent', op)).toBe(false)
    }
  })

  it('规则：排板不能带离涨停多近，扫板不能带封单、首封、炸板，扫板必须有加价', () => {
    expect(limitUpRuleSchema.safeParse(queue()).success).toBe(true)
    expect(limitUpRuleSchema.safeParse(sweep()).success).toBe(true)
    expect(limitUpRuleSchema.safeParse(queue({ gapMax: 1 })).success).toBe(false)
    expect(limitUpRuleSchema.safeParse(sweep({ sealRatioMin: 1 })).success).toBe(false)
    expect(limitUpRuleSchema.safeParse(sweep({ addPercent: null })).success).toBe(false)
    expect(limitUpRuleSchema.safeParse(queue({ ticketCash: '0' })).success).toBe(false)
  })
})
