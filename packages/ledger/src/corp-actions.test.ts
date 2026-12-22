// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { buildDailyNav } from './daily-nav.ts'
import {
  addMonths,
  beijingDayStart,
  corpAdjustOfFlow,
  corpAdjustOfTrade,
  dividendTaxRate,
  planCorpActions,
  referencePrice,
  replayLots,
  type CorpEvent,
  type CorpFlowIn,
  type CorpPlan,
  type CorpPlanInput,
  type CorpTradeIn,
} from './corp-actions.ts'
import { canon, dec } from './num.ts'
import { pairFills, type FillIn, type SpecIn } from './pairing.ts'
import { sellableBreakdown } from './sellable.ts'
import vectors from './corp-actions.vectors.json' with { type: 'json' }

// 金样例：corp-actions.vectors.json 由 packages/ledger/scripts/corp_actions_reference.py 跑出（照 TSP 口径另写的 Python 参考实现，
// 生成办法写在文件的 source 里）。这里逐个样例对规划出的记录（成交、资金流水，逐字段）、记完之后的批次，以及重跑是空的。

type Scenario = (typeof vectors.scenarios)[number]

const inputOf = (scenario: Scenario): CorpPlanInput => ({
  instrument: scenario.instrument,
  tickSize: scenario.tickSize,
  trades: scenario.trades as unknown as CorpTradeIn[],
  flows: scenario.flows as unknown as CorpFlowIn[],
  events: scenario.events as unknown as CorpEvent[],
  prevCloses: scenario.prevCloses as Record<string, string>,
  now: scenario.now,
  unavailable: ('unavailable' in scenario ? scenario.unavailable : null) as CorpPlanInput['unavailable'],
})

/** 把规划的记录写进「台账」（id 同参考脚本的 applied）。 */
function applied(input: CorpPlanInput, plan: CorpPlan, tag: string): CorpPlanInput {
  return {
    ...input,
    trades: [
      ...input.trades,
      ...plan.trades.map((trade, index) => ({ ...trade, id: `${tag}:t${index}`, seq: 1000 + index })),
    ],
    flows: [...input.flows, ...plan.flows.map((flow, index) => ({ ...flow, id: `${tag}:f${index}` }))],
  }
}

const lotsOf = (input: CorpPlanInput) =>
  replayLots(input.trades, input.flows, input.now + 1).lots.map((lot) => ({
    id: lot.id,
    time: lot.time,
    qty: canon(lot.qty),
    cost: canon(lot.cost),
    income: canon(lot.income),
  }))

const SPEC: SpecIn = { kind: 'stock', base: 'X', quote: 'CNY', tickSize: '0.01', contractSize: '1', allowShort: false }

/** 台账成交 + 红利应收 → 配对的输入（同 derive / nav-view 的写法）。 */
function fillsOf(input: CorpPlanInput): FillIn[] {
  return [
    ...input.trades.map((trade): FillIn => {
      const corp = corpAdjustOfTrade(trade)
      return {
        id: trade.id,
        kind: 'fill',
        side: trade.side,
        qty: trade.qty,
        price: trade.price,
        time: trade.time,
        seq: trade.seq,
        fees: [],
        ...(corp ? { corp } : {}),
      }
    }),
    ...input.flows.flatMap((flow): FillIn[] => {
      const corp = corpAdjustOfFlow(flow)
      return corp
        ? [{ id: flow.id, kind: 'fill', side: 'buy', qty: '0', price: '0', time: flow.time, seq: -1, fees: [], corp }]
        : []
    }),
  ]
}

describe('除权与分红的金样例（Python 参考实现跑出）', () => {
  for (const scenario of vectors.scenarios) {
    it(scenario.name, () => {
      const input = inputOf(scenario)
      const plan = planCorpActions(input)
      expect(plan.trades).toEqual(scenario.expected.trades)
      expect(plan.flows).toEqual(scenario.expected.flows)
      const after = applied(input, plan, 'run1')
      expect(lotsOf(after)).toEqual(scenario.expected.lots)
      // 重跑不二次应用
      const again = planCorpActions(after)
      expect(again).toEqual({ trades: scenario.rerun.trades, flows: scenario.rerun.flows })
      expect(again.trades.length + again.flows.length).toBe(0)
      // 配对（仓位表、净值、回合用的那一套）跟批次对得上：股数逐个相等，成本差在 18 位小数的舍入以内
      const paired = pairFills(fillsOf(after), SPEC, 'fifo')
      expect(paired.position.lots.map((lot) => lot.qty)).toEqual(scenario.expected.lots.map((lot) => lot.qty))
      paired.position.lots.forEach((lot, index) => {
        const cost = dec(lot.price).times(lot.qty)
        expect(cost.minus(scenario.expected.lots[index]!.cost).abs().lt('1e-12')).toBe(true)
      })
    })
  }
})

describe('参考价、红利税税率', () => {
  it('参考价按最小价位四舍五入', () => {
    expect(referencePrice('11', dec('0'), dec('0.3'), '0.01')).toBe('8.46')
    expect(referencePrice('12.30', dec('0.25'), dec('0.3'), '0.01')).toBe('9.27')
    // 恰好半分：10.01 − 0.005 = 10.005，五入成 10.01
    expect(referencePrice('10.01', dec('0.005'), dec('0'), '0.01')).toBe('10.01')
    expect(referencePrice('2.468', dec('0.02'), dec('1'), '0.001')).toBe('1.224')
  })

  it('持有期按自然月对日、月末对齐', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
    expect(canon(dividendTaxRate('2026-05-14', '2026-06-15'))).toBe('0.2')
    expect(canon(dividendTaxRate('2026-05-14', '2026-06-16'))).toBe('0.1')
    expect(canon(dividendTaxRate('2025-06-15', '2026-06-16'))).toBe('0.1')
    expect(canon(dividendTaxRate('2025-06-15', '2026-06-17'))).toBe('0')
  })
})

describe('送转成交在可卖里', () => {
  it('送转股跟原批次同一天起可卖，除权日当天新买的 T+1 锁着', () => {
    const breakdown = sellableBreakdown({
      fills: [
        { side: 'buy', qty: '1000', tradeDate: '2026-06-01' },
        { side: 'buy', qty: '300', tradeDate: '2026-06-15', split: { before: '1000', after: '1300' } },
        { side: 'buy', qty: '200', tradeDate: '2026-06-15' },
      ],
      pendingSells: [],
      today: '2026-06-15',
      settlement: 'T+1',
    })
    expect(breakdown).toMatchObject({ held: '1500', available: '1300', t1Locked: '200' })
  })
})

describe('没有公司行为时配对不变', () => {
  it('不带 corp 的成交，Match 里没有 income', () => {
    const paired = pairFills(
      [
        { id: 'a', kind: 'fill', side: 'buy', qty: '100', price: '10', time: 1, seq: 1, fees: [] },
        { id: 'b', kind: 'fill', side: 'sell', qty: '100', price: '11', time: 2, seq: 2, fees: [] },
      ],
      SPEC,
    )
    expect(paired.matches[0]).not.toHaveProperty('income')
  })
})

describe('净值在除权日不出现假跌（P09 口径）', () => {
  // 登记日 06-12 收盘 11.00 / 22.50，除权日 06-15 收在参考价上：净值只差参考价按分取整的那一点
  const settle = (day: string) => beijingDayStart(day) + (15 * 60 + 5) * 60_000
  const navOf = (scenario: { bonus: string; cash: string; close12: string; close15: string }, withCorp: boolean) => {
    const input: CorpPlanInput = {
      instrument: 'X.XSHG',
      tickSize: '0.01',
      trades: [
        { id: 'b', side: 'buy', qty: '1000', price: '10', time: beijingDayStart('2026-06-01') + 36_000_000, seq: 1 },
      ],
      flows: [],
      events: [
        {
          instrument: 'X.XSHG',
          asset: 'stock',
          recordDate: '2026-06-12',
          exDate: '2026-06-15',
          payDate: '2026-06-15',
          bonusPer10: scenario.bonus,
          cashPer10: scenario.cash,
          plan: null,
          source: { provider: 'sim', dataset: 'cn.events', report: null },
        },
      ],
      now: beijingDayStart('2026-06-15'),
    }
    const after = withCorp ? applied(input, planCorpActions(input), 'r') : input
    const series = buildDailyNav({
      currency: 'CNY',
      initialCash: '100000',
      start: beijingDayStart('2026-06-01'),
      asOf: settle('2026-06-15'),
      instruments: [
        {
          instrument: 'X.XSHG',
          spec: SPEC,
          fills: fillsOf({ ...after, flows: [] }),
          closes: [
            { day: '2026-06-12', settleAt: settle('2026-06-12'), close: scenario.close12 },
            { day: '2026-06-15', settleAt: settle('2026-06-15'), close: scenario.close15 },
          ],
          income: after.flows.flatMap((flow) =>
            flow.corp.kind === 'dividendAccrual' ? [{ id: flow.id, time: flow.time, amount: flow.corp.cash }] : [],
          ),
        },
      ],
      benchmark: null,
    })
    const [before, ex] = series.points
    // 配对把单位成本存成 18 位小数（num.ts），1300 股 × 7.692307692307692308 比 10000 多 4e-16：按分比
    return ex!.nav!.minus(before!.nav!).toFixed(2)
  }

  it('10 送 3：股数变多，净值只差参考价取整', () => {
    expect(navOf({ bonus: '3', cash: '0', close12: '11.00', close15: '8.46' }, true)).toBe('-2.00')
    // 没记公司行为：1000 股按除权后的价算，假跌 2540
    expect(navOf({ bonus: '3', cash: '0', close12: '11.00', close15: '8.46' }, false)).toBe('-2540.00')
  })

  it('10 派 2.5 元：红利从除权日起计进净值', () => {
    expect(navOf({ bonus: '0', cash: '2.5', close12: '22.50', close15: '22.25' }, true)).toBe('0.00')
    expect(navOf({ bonus: '0', cash: '2.5', close12: '22.50', close15: '22.25' }, false)).toBe('-250.00')
  })
})
