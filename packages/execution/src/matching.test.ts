// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { canon, dec } from '@katanaview/ledger'
import { matchPrint, remaining, type EngineOrder, type MatchRules, type Print } from './matching'

// 回放撮合规则逐条的单测（决策记录 0016）。每个用例用固定的逐笔序列，手算结果写在注释里。
// 价格最小价位 1，数量步长 0（不取整），除非用例另说。时间只看先后：提交时刻（activeFrom）是 100。

const RULES: MatchRules = { tickSize: dec('1'), qtyStep: dec('0'), slippageTicks: 0, limitTouchFills: false }

const print = (time: number, price: number, amount: number, quote?: { bid: number; ask: number }): Print => ({
  id: `p${time}`,
  time,
  price: dec(String(price)),
  amount: dec(String(amount)),
  side: 'unknown',
  bid: quote ? dec(String(quote.bid)) : null,
  ask: quote ? dec(String(quote.ask)) : null,
})

let seq = 0
const order = (
  fields: Partial<Omit<EngineOrder, 'qty' | 'filled' | 'limit' | 'stop'>> & {
    qty: number
    limit?: number
    stop?: number
  },
): EngineOrder => ({
  id: fields.id ?? `o${++seq}`,
  side: fields.side ?? 'buy',
  type: fields.type ?? 'market',
  qty: dec(String(fields.qty)),
  filled: dec('0'),
  limit: fields.limit === undefined ? null : dec(String(fields.limit)),
  stop: fields.stop === undefined ? null : dec(String(fields.stop)),
  triggered: false,
  activeFrom: fields.activeFrom ?? 100,
  seq: fields.seq ?? ++seq,
})

/** 依次喂逐笔，返回 [价格 × 数量 / 流动性] 这样的简写，好和手算对。 */
function run(orders: EngineOrder[], prints: Print[], rules: MatchRules = RULES): string[] {
  const out: string[] = []
  for (const one of prints)
    for (const fill of matchPrint(orders, one, rules))
      out.push(
        `${fill.orderId}:${canon(fill.price)}x${canon(fill.qty)}${fill.liquidity === 'maker' ? 'm' : 't'}@${fill.time}`,
      )
  return out
}

describe('回放撮合：市价', () => {
  it('从提交之后的第一笔起，按每笔的成交价吃每笔的量；提交同一毫秒的不算', () => {
    const buy = order({ id: 'B', qty: 5 })
    // t=100 与提交同一毫秒，跳过；t=101 价50 量2 → 2@50；t=102 价51 量2 → 2@51；t=103 价52 量10 → 只要剩下的 1@52
    // 均价 = (2×50 + 2×51 + 1×52) / 5 = 254 / 5 = 50.8
    expect(run([buy], [print(100, 49, 3), print(101, 50, 2), print(102, 51, 2), print(103, 52, 10)])).toEqual([
      'B:50x2t@101',
      'B:51x2t@102',
      'B:52x1t@103',
    ])
    expect(canon(remaining(buy))).toBe('0')
  })

  it('滑点按跳数：买加卖减（TradingView 的滑点加在市价单与止损单的成交价上）', () => {
    // 最小价位 0.5，滑点 2 跳 = 1：买 100 → 101；卖 100 → 99
    const rules = { ...RULES, tickSize: dec('0.5'), slippageTicks: 2 }
    const buy = order({ id: 'B', qty: 1 })
    const sell = order({ id: 'S', side: 'sell', qty: 1 })
    expect(run([buy, sell], [print(101, 100, 5)], rules)).toEqual(['B:101x1t@101', 'S:99x1t@101'])
  })

  it('同一笔逐笔的量只有一份：先来的先吃（提交次序），后来的拿剩下的', () => {
    const first = order({ id: 'A', qty: 3, seq: 1 })
    const second = order({ id: 'B', qty: 3, seq: 2 })
    // 量 4：A 吃 3，B 吃 1；下一笔量 5：B 再吃 2
    expect(run([second, first], [print(101, 50, 4), print(102, 50, 5)])).toEqual([
      'A:50x3t@101',
      'B:50x1t@101',
      'B:50x2t@102',
    ])
  })

  it('数量按最小步长向下取整，取整成 0 就不成', () => {
    const rules = { ...RULES, qtyStep: dec('1') }
    const buy = order({ id: 'B', qty: 5 })
    // 量 2.7 → 取整 2；量 0.6 → 取整 0，不成；量 9 → 剩下的 3
    expect(run([buy], [print(101, 50, 2.7), print(102, 50, 0.6), print(103, 50, 9)], rules)).toEqual([
      'B:50x2t@101',
      'B:50x3t@103',
    ])
  })
})

describe('回放撮合：限价', () => {
  it('挂着等的买单：成交价穿过才成交，按委托价成交（maker）；刚好在委托价上不算', () => {
    const buy = order({ id: 'B', type: 'limit', qty: 5, limit: 100 })
    // 价100 触价不算；价101 不到；价99 量3 → 3@100；价98 量4 → 剩下的 2@100
    expect(run([buy], [print(101, 100, 9), print(102, 101, 9), print(103, 99, 3), print(104, 98, 4)])).toEqual([
      'B:100x3m@103',
      'B:100x2m@104',
    ])
  })

  it('挂着等的卖单：成交价高过委托价才成交', () => {
    const sell = order({ id: 'S', side: 'sell', type: 'limit', qty: 2, limit: 100 })
    expect(run([sell], [print(101, 100, 9), print(102, 101, 1), print(103, 102, 5)])).toEqual([
      'S:100x1m@102',
      'S:100x1m@103',
    ])
  })

  it('账户设成「触价就成交」：成交价刚好在委托价上也成交', () => {
    const buy = order({ id: 'B', type: 'limit', qty: 5, limit: 100 })
    expect(run([buy], [print(101, 100, 4)], { ...RULES, limitTouchFills: true })).toEqual(['B:100x4m@101'])
  })

  it('委托价已经跨过当时的卖一（可立即成交）：当 taker，按这笔的成交价成交，不是按委托价', () => {
    // 买限价 102，这笔成交前卖一 101、成交价 101 → 101（比委托价好 1）
    const buy = order({ id: 'B', type: 'limit', qty: 2, limit: 102 })
    expect(run([buy], [print(101, 101, 5, { bid: 100, ask: 101 })])).toEqual(['B:101x2t@101'])
  })

  it('可立即成交但这笔扫过了委托价：这笔不成', () => {
    // 买限价 102，成交前卖一 101，但这笔成交价 103（扫档）→ 超过委托价，不成；
    // 下一笔：卖一回到 102、成交价 102（≤ 委托价）→ 2@102
    const buy = order({ id: 'B', type: 'limit', qty: 2, limit: 102 })
    expect(
      run([buy], [print(101, 103, 5, { bid: 100, ask: 101 }), print(102, 102, 5, { bid: 101, ask: 102 })]),
    ).toEqual(['B:102x2t@102'])
  })

  it('没有成交前报价就当不可立即成交，按挂着等的规则走（保守）', () => {
    const buy = order({ id: 'B', type: 'limit', qty: 2, limit: 102 })
    // 成交价 101 < 102 穿过 → 按委托价 102 成交（比 101 差，保守）
    expect(run([buy], [print(101, 101, 5)])).toEqual(['B:102x2m@101'])
  })
})

describe('回放撮合：止损与止损限价', () => {
  it('买止损：成交价到触发价才触发，触发那一笔起变成市价单，触发那笔本身也吃；触发后价格回头不撤', () => {
    const stop = order({ id: 'S', type: 'stop', qty: 5, stop: 105 })
    // 价104 不触发；价106 量2 → 触发，2@106（跳空比触发价差 1）；价104 量5 → 已触发，剩下的 3@104
    expect(run([stop], [print(101, 104, 9), print(102, 106, 2), print(103, 104, 5)])).toEqual([
      'S:106x2t@102',
      'S:104x3t@103',
    ])
  })

  it('卖止损：成交价跌到触发价触发；滑点按跳数加在成交价上（卖减）', () => {
    const stop = order({ id: 'S', side: 'sell', type: 'stop', qty: 1, stop: 95 })
    // 价96 不触发；价95 量3 → 触发，95 − 2 = 93
    expect(run([stop], [print(101, 96, 3), print(102, 95, 3)], { ...RULES, slippageTicks: 2 })).toEqual(['S:93x1t@102'])
  })

  it('止损限价：触发后按限价单走。触发那笔可立即成交就当 taker 吃', () => {
    // 买，触发 105，限价 107。价106 量3 成交前卖一 106 → 触发；107 ≥ 卖一 106，可立即成交 → 3@106（taker）
    // 下一笔：价106 量9 成交前卖一 106 → 又可立即成交 → 剩下的 1@106
    const stop = order({ id: 'S', type: 'stop_limit', qty: 4, stop: 105, limit: 107 })
    expect(
      run([stop], [print(101, 106, 3, { bid: 105, ask: 106 }), print(102, 106, 9, { bid: 105, ask: 106 })]),
    ).toEqual(['S:106x3t@101', 'S:106x1t@102'])
  })

  it('止损限价：触发那笔已经跳过了限价就先不成，之后价格穿回限价以内才成交，按限价（maker）', () => {
    // 买，触发 105，限价 106。价108 成交前卖一 108 → 触发，但 106 < 卖一，不可立即成交；挂着等，108 没穿过 106 → 不成；
    // 价105 量2、成交前买一105卖一107（106 < 卖一，还是挂着等）：105 < 106 穿过 → 2@106（maker）
    const stop = order({ id: 'S', type: 'stop_limit', qty: 2, stop: 105, limit: 106 })
    expect(
      run([stop], [print(101, 108, 5, { bid: 107, ask: 108 }), print(102, 105, 2, { bid: 105, ask: 107 })]),
    ).toEqual(['S:106x2m@102'])
  })
})

describe('回放撮合：room（括号单的出场额度）', () => {
  it('额度为 0 的委托不成交也不触发；额度变成 1 以后只成交 1', () => {
    const exit = order({ id: 'X', side: 'sell', type: 'stop', qty: 4, stop: 95 })
    let room = dec('0')
    const hit = (one: Print) => matchPrint([exit], one, RULES, () => room)
    expect(hit(print(101, 94, 9))).toEqual([])
    expect(exit.triggered).toBe(false)
    room = dec('1')
    const fills = hit(print(102, 94, 9))
    expect(fills.map((f) => `${canon(f.price)}x${canon(f.qty)}`)).toEqual(['94x1'])
    expect(exit.triggered).toBe(true)
  })
})
