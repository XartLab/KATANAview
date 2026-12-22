// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  beijingDayStart,
  corpAdjustOfFlow,
  corpAdjustOfTrade,
  planCorpActions,
  replayLots,
  type CorpEvent,
  type CorpPlanInput,
  type CorpTradeIn,
} from './corp-actions.ts'
import { dec, ZERO } from './num.ts'
import { pairFills, type FillIn } from './pairing.ts'

// 除权与分红的性质测试（#2984，fast-check）：随机的买卖（含登记日当天卖、除权日当天买、卖到空仓再买）与一到三次方案（送转、派现、
// 两样都有、什么都没有），按天在盘后跑规划、把记录写进台账，再守三件事：
// 1. 总成本不变：每次送转前后，享有的那几批的总成本相等（等于记录里的 cost）；
// 2. 重跑不二次应用：每天跑完再跑一次是空的，最后一天之后从头补跑一遍也是空的；
// 3. 股数是非负整数：任何时候的批次股数都是非负整数，配对（仓位表用的那一套）的持仓与批次之和相等。

const DAYS = Array.from({ length: 20 }, (_, index) => {
  const day = new Date(Date.UTC(2026, 5, 1 + index))
  return day.toISOString().slice(0, 10)
}).filter((day) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return weekday !== 0 && weekday !== 6
})
const at = (day: string, minutes: number) => beijingDayStart(day) + minutes * 60_000
const SETTLE = 15 * 60 + 5
const SOURCE = { provider: 'sim', dataset: 'cn.events', report: null }

const op = fc.record({
  day: fc.integer({ min: 0, max: DAYS.length - 1 }),
  // 9:31 到 14:59
  minute: fc.integer({ min: 9 * 60 + 31, max: 14 * 60 + 59 }),
  side: fc.constantFrom<'buy' | 'sell'>('buy', 'buy', 'sell'),
  lots: fc.integer({ min: 1, max: 30 }),
  odd: fc.integer({ min: 0, max: 99 }),
  cents: fc.integer({ min: 100, max: 9_999 }),
})
const plan = fc.record({
  day: fc.integer({ min: 1, max: DAYS.length - 1 }),
  bonus: fc.constantFrom('0', '1', '2', '3', '4.5', '10'),
  cash: fc.constantFrom('0', '0.5', '1', '2.5', '3.21', '12'),
})

type Op = { day: number; minute: number; side: 'buy' | 'sell'; lots: number; odd: number; cents: number }
type Plan = { day: number; bonus: string; cash: string }
type Case = { ops: Op[]; plans: Plan[] }

function build({ ops, plans }: Case): { trades: CorpTradeIn[]; events: CorpEvent[] } {
  const sorted = [...ops].sort((a, b) => a.day - b.day || a.minute - b.minute)
  let held = 0
  const trades: CorpTradeIn[] = []
  sorted.forEach((item, index) => {
    // 卖出不超过持仓（A 股模拟盘只做多）；零股（odd）只在卖出时出现，造出不是 100 倍数的批次
    const qty = item.side === 'buy' ? item.lots * 100 : Math.min(held, item.lots * 100 + item.odd)
    if (qty <= 0) return
    held += item.side === 'buy' ? qty : -qty
    trades.push({
      id: `f${index}`,
      side: item.side,
      qty: String(qty),
      price: (item.cents / 100).toFixed(2),
      time: at(DAYS[item.day]!, item.minute),
      seq: index + 1,
    })
  })
  const seen = new Set<number>()
  const events = plans.flatMap((item): CorpEvent[] => {
    if (seen.has(item.day)) return []
    seen.add(item.day)
    return [
      {
        instrument: 'X.XSHG',
        asset: 'stock',
        recordDate: DAYS[item.day - 1]!,
        exDate: DAYS[item.day]!,
        payDate: DAYS[item.day]!,
        bonusPer10: item.bonus,
        cashPer10: item.cash,
        plan: null,
        source: SOURCE,
      },
    ]
  })
  return { trades, events }
}

/** 按天在盘后跑一次规划、写进台账；每天跑完立刻再跑一次必须是空的。 */
function runDaily(trades: CorpTradeIn[], events: CorpEvent[]): CorpPlanInput {
  let input: CorpPlanInput = { instrument: 'X.XSHG', tickSize: '0.01', trades: [], flows: [], events, now: 0 }
  let made = 0
  for (const day of DAYS) {
    const now = at(day, SETTLE)
    // 今天收盘前的成交进台账，再在盘后跑
    input = {
      ...input,
      now,
      trades: [...input.trades, ...trades.filter((t) => t.time <= now && !input.trades.includes(t))],
    }
    const plan = planCorpActions(input)
    input = {
      ...input,
      trades: [...input.trades, ...plan.trades.map((trade) => ({ ...trade, id: `c${++made}`, seq: 10_000 + made }))],
      flows: [...input.flows, ...plan.flows.map((flow) => ({ ...flow, id: `c${++made}` }))],
    }
    const again = planCorpActions(input)
    expect(again.trades.length + again.flows.length).toBe(0)
  }
  return input
}

const isNonNegativeInteger = (value: ReturnType<typeof dec>) => value.gte(0) && value.isInteger()

describe('除权与分红的性质', () => {
  it('总成本不变、重跑不二次应用、股数是非负整数', () => {
    fc.assert(
      fc.property(
        fc.array(op, { minLength: 1, maxLength: 12 }),
        fc.array(plan, { minLength: 1, maxLength: 3 }),
        (ops, plans) => {
          const { trades, events } = build({ ops, plans })
          const input = runDaily(trades, events)
          // 从头补跑（最后一天之后一次跑完）也是空的
          const late = planCorpActions({ ...input, now: at(DAYS.at(-1)!, SETTLE) + 86_400_000 })
          expect(late.trades.length + late.flows.length).toBe(0)

          for (const flow of input.flows) {
            const corp = flow.corp
            if (corp.kind !== 'dividendAccrual' || corp.exDate === null) continue
            const exAt = beijingDayStart(corp.exDate)
            // 1. 除权前后享有的批次总成本相等，股数等于记录的前后股数
            const before = replayLots(input.trades, input.flows, exAt).lots
            const after = replayLots(input.trades, input.flows, exAt + 1).lots
            const sum = (lots: typeof before, key: 'qty' | 'cost') =>
              lots.reduce((total, lot) => total.plus(lot[key]), ZERO)
            expect(sum(before, 'cost').eq(dec(corp.cost!))).toBe(true)
            expect(sum(after, 'cost').eq(dec(corp.cost!))).toBe(true)
            expect(sum(before, 'qty').eq(dec(corp.qtyBefore!))).toBe(true)
            expect(sum(after, 'qty').eq(dec(corp.qtyAfter!))).toBe(true)
            // 红利按分摊到批次上，加起来等于账户的红利（不多不少）
            const income = (lots: typeof before) => lots.reduce((total, lot) => total.plus(lot.income), ZERO)
            expect(income(after).minus(income(before)).eq(dec(corp.cash))).toBe(true)
          }

          // 3. 每个时刻的批次股数是非负整数；配对的持仓与批次之和相等
          for (const day of DAYS) {
            const lots = replayLots(input.trades, input.flows, at(day, SETTLE) + 1).lots
            for (const lot of lots) expect(isNonNegativeInteger(lot.qty)).toBe(true)
          }
          const fills: FillIn[] = [
            ...input.trades.map((trade): FillIn => {
              const corp = corpAdjustOfTrade(trade)
              const { corp: _record, ...rest } = trade
              return { ...rest, kind: 'fill', fees: [], ...(corp ? { corp } : {}) }
            }),
            ...input.flows.flatMap((flow): FillIn[] => {
              const corp = corpAdjustOfFlow(flow)
              return corp
                ? [
                    {
                      id: flow.id,
                      kind: 'fill',
                      side: 'buy',
                      qty: '0',
                      price: '0',
                      time: flow.time,
                      seq: -1,
                      fees: [],
                      corp,
                    },
                  ]
                : []
            }),
          ]
          const paired = pairFills(fills, {
            kind: 'stock',
            base: 'X',
            quote: 'CNY',
            tickSize: '0.01',
            contractSize: '1',
            allowShort: false,
          })
          const lots = replayLots(input.trades, input.flows).lots
          expect(dec(paired.position.qty).eq(lots.reduce((total, lot) => total.plus(lot.qty), ZERO))).toBe(true)
          for (const lot of paired.position.lots) expect(isNonNegativeInteger(dec(lot.qty))).toBe(true)
        },
      ),
      { numRuns: 300 },
    )
  })
})
