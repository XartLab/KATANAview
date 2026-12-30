// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { canon, dec, type Dec } from '@katanaview/ledger'
import {
  barMatcher,
  barPath,
  matchBar,
  matchPrint,
  MarketVolume,
  remaining,
  roleOf,
  type BarPrint,
  type EngineOrder,
  type MatchRules,
  type Print,
} from './matching.ts'

// 回放撮合规则逐条的单测（决策记录 0016）。每个用例用固定的逐笔序列，手算结果写在注释里。
// 价格最小价位 1，数量步长 0（不取整），除非用例另说。时间只看先后：提交时刻（activeFrom）是 100。

const RULES: MatchRules = { tickSize: dec('1'), qtyStep: dec('0'), slippageTicks: 0, limitTouchFills: false }

const print = (time: number, price: number, amount: number, quote?: { bid: number; ask: number }) => ({
  id: `p${time}`,
  time,
  price: dec(String(price)),
  amount,
  volume: new MarketVolume(dec(String(amount))),
  side: 'unknown' as const,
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
  ...(fields.role ? { role: fields.role } : {}),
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

it('按标记价移动的止损不随缺少标记价的成交上移', () => {
  const stop = order({ side: 'sell', type: 'stop', qty: 1, stop: 93 })
  stop.triggerOn = 'mark'
  const move = (row: EngineOrder, seen: Dec) => {
    row.stop = seen.minus(5)
  }
  matchPrint([stop], print(101, 115, 1), RULES, remaining, undefined, '', move)
  expect(canon(stop.stop!)).toBe('93')
  matchPrint([stop], { ...print(102, 115, 1), mark: dec('110') }, RULES, remaining, undefined, '', move)
  expect(canon(stop.stop!)).toBe('105')
})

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

  it('可立即成交但这笔扫过了委托价：这笔不成，从此挂着，算挂单', () => {
    // 买限价 102，成交前卖一 101，但这笔成交价 103（扫档）→ 超过委托价，不成；
    // 下一笔：卖一回到 102、成交价 102（≤ 委托价）→ 2@102
    const buy = order({ id: 'B', type: 'limit', qty: 2, limit: 102 })
    expect(
      run([buy], [print(101, 103, 5, { bid: 100, ask: 101 }), print(102, 102, 5, { bid: 101, ask: 102 })]),
    ).toEqual(['B:102x2m@102'])
  })

  it('没有成交前报价就看最新价：越过了是吃单，按市场价成交，不按委托价', () => {
    const buy = order({ id: 'B', type: 'limit', qty: 2, limit: 102 })
    expect(run([buy], [print(101, 101, 5)])).toEqual(['B:101x2t@101'])
  })
})

describe('吃单只管那一刻：没成交完的立即转成挂单', () => {
  it('前一张单把那一笔的量吃光：后一张限价转挂单，等价格穿过，按限价成交', () => {
    const orders = () => [
      order({ id: 'M', qty: 1, seq: 1 }),
      order({ id: 'L', type: 'limit', qty: 1, limit: 100, seq: 2, role: 'taker' }),
    ]
    expect(run(orders(), [print(101, 101, 1), print(102, 100, 10)])).toEqual(['M:101x1t@101'])
    expect(run(orders(), [print(101, 101, 1), print(102, 97, 10)])).toEqual(['M:101x1t@101', 'L:100x1m@102'])
    // 那一笔在限价以内，只是量没了：一样转挂单
    expect(run(orders(), [print(101, 99, 1), print(102, 97, 10)])).toEqual(['M:99x1t@101', 'L:100x1m@102'])
  })

  it('那一刻只成交了一部分：剩下的按限价、按挂单收费，没有盘口也一样', () => {
    const buy = order({ id: 'B', type: 'limit', qty: 5, limit: 102, role: 'taker' })
    expect(run([buy], [print(101, 100, 2), print(102, 99, 2), print(103, 102, 9), print(104, 101, 9)])).toEqual([
      'B:100x2t@101',
      'B:102x2m@102',
      'B:102x1m@104',
    ])
  })

  it('随机：吃单只出现在提交后的第一笔；别的每一笔都按自己的限价、算挂单', () => {
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const seen = { taker: 0, maker: 0, starved: 0 }
    for (let round = 0; round < 300; round += 1) {
      const orders = Array.from({ length: 4 }, (_, i) => {
        const side = random() < 0.5 ? ('buy' as const) : ('sell' as const)
        const limit = 97 + Math.floor(random() * 7)
        // 提交时最新价 100、没有盘口
        const role = roleOf(side, dec(String(limit)), { bid: null, ask: null, last: dec('100') })
        return order({ id: `L${i}`, side, type: 'limit', qty: 1 + Math.floor(random() * 4), limit, seq: i, role })
      })
      let price = 100
      const prints = Array.from({ length: 12 }, (_, i) => {
        price += Math.floor(random() * 5) - 2
        return print(101 + i, price, 1 + Math.floor(random() * 3))
      })
      for (const one of prints)
        for (const fill of matchPrint(orders, one, RULES)) {
          const mine = orders.find((item) => item.id === fill.orderId)!
          seen[fill.liquidity] += 1
          if (fill.liquidity === 'taker') expect(fill.time).toBe(101)
          else expect(canon(fill.price)).toBe(canon(mine.limit!))
        }
      const crossed = orders.filter((item) =>
        item.side === 'buy' ? item.limit!.gt(prints[0]!.price) : item.limit!.lt(prints[0]!.price),
      )
      if (crossed.reduce((sum, item) => sum + item.qty.toNumber(), 0) > prints[0]!.amount) seen.starved += 1
    }
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(50)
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

  it('止损限价：触发后按限价单走。触发那笔可立即成交就当 taker 吃，没吃完的挂着', () => {
    // 买，触发 105，限价 107。价106 量3 成交前卖一 106 → 触发；107 ≥ 卖一 106，可立即成交 → 3@106（taker）
    // 剩下的 1 从此挂着：下一笔价106 穿过限价 107 → 按 107（maker）
    const stop = order({ id: 'S', type: 'stop_limit', qty: 4, stop: 105, limit: 107 })
    expect(
      run([stop], [print(101, 106, 3, { bid: 105, ask: 106 }), print(102, 106, 9, { bid: 105, ask: 106 })]),
    ).toEqual(['S:106x3t@101', 'S:107x1m@102'])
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

describe('按 K 线估算（规则 B1～B8，决策记录 0032）', () => {
  // 一根 1 分钟线：开盘 1000，收盘 61000。路径点的时刻：开 1000，第一个极值 21000，第二个极值 41000，收 60999。
  const bar = (open: number, high: number, low: number, close: number, volume = 100): BarPrint => ({
    time: 1000,
    end: 61000,
    open: dec(String(open)),
    high: dec(String(high)),
    low: dec(String(low)),
    close: dec(String(close)),
    volume: dec(String(volume)),
  })
  const at = (fields: Parameters<typeof order>[0]) => order({ activeFrom: 1000, ...fields })
  const runBar = (
    orders: EngineOrder[],
    one: BarPrint,
    rules: MatchRules = RULES,
    room?: (order: EngineOrder) => Dec,
    rivals?: (order: EngineOrder) => EngineOrder[],
  ) =>
    matchBar(orders, one, rules, room, rivals).map(
      (fill) =>
        `${fill.orderId}:${canon(fill.price)}x${canon(fill.qty)}${fill.liquidity === 'maker' ? 'm' : 't'}@${fill.time}`,
    )

  it('路径顺序：开盘价离最高价更近走 开→高→低→收，否则 开→低→高→收（相等也走低先）', () => {
    // 开100 高102 低95：离高 2 < 离低 5 → O H L C
    expect(barPath(bar(100, 102, 95, 99)).map((leg) => `${leg.leg}${canon(leg.price)}@${leg.time}`)).toEqual([
      'O100@1000',
      'H102@21000',
      'L95@41000',
      'C99@60999',
    ])
    // 开100 高104 低97：离高 4 > 离低 3 → O L H C；开100 高103 低97：相等 → 低先
    expect(barPath(bar(100, 104, 97, 102)).map((leg) => leg.leg)).toEqual(['O', 'L', 'H', 'C'])
    expect(barPath(bar(100, 103, 97, 102)).map((leg) => leg.leg)).toEqual(['O', 'L', 'H', 'C'])
  })

  it('B9：一个路径点一个路径点地撮合，中途换了委托，接着用剩下的量', () => {
    // 开100 高104 低97 收102，量 100：O L H C 各 25。先一张买 60：O 吃 25、L 25、H 10（用到第 2 个路径点）。
    const matcher = barMatcher(bar(100, 104, 97, 102, 100), RULES)
    const walk = (from: number, order: EngineOrder) => {
      const fills: string[] = []
      const queue = matcher.queueOf([order])
      for (let k = from; k < 4; k++)
        matcher.step(k, queue, { room: remaining, onFill: (fill) => fills.push(canon(fill.qty)) })
      return fills
    }
    expect(walk(0, at({ qty: 60 }))).toEqual(['25', '25', '10'])
    // 再一张卖 100 的止损 98，从第 3 个路径点（C）起：前面的 L97 不算，C 102 也到不了 98，不触发。
    expect(walk(3, at({ side: 'sell', type: 'stop', stop: 98, qty: 100 }))).toEqual([])
    // 同一张换成市价卖，只能吃 C 点剩下的 25（H 点剩的 15 已经过去了）。
    expect(matcher.fillableAfter(2, dec('100'))).toBe(true)
    expect(walk(3, at({ side: 'sell', qty: 100 }))).toEqual(['25'])
    expect(matcher.fillableAfter(2, dec('100'))).toBe(false)
  })

  it('B9：before 说停，这一根后面都不成交，止损也不算触发', () => {
    const matcher = barMatcher(bar(100, 104, 97, 102, 100), RULES)
    const stop = at({ side: 'sell', type: 'stop', stop: 98, qty: 10 })
    const seen: string[] = []
    const before = (point: Dec) => (seen.push(canon(point)), false)
    matcher.step(1, matcher.queueOf([stop]), { room: remaining, before })
    expect(seen).toEqual(['98'])
    expect(stop).toMatchObject({ triggered: false })
  })

  it('量平分给四个点，余数给收盘点', () => {
    // 10 / 4 = 2.5；1 / 3 这类除不尽的：前三个向下取到 18 位，收盘点拿剩下的，四个加起来正好是总量
    expect(barPath(bar(100, 104, 97, 102, 10)).map((leg) => canon(leg.amount))).toEqual(['2.5', '2.5', '2.5', '2.5'])
    const odd = barPath(bar(100, 104, 97, 102, 1))
    expect(canon(odd.reduce((sum, leg) => sum.plus(leg.amount), dec('0')))).toBe('1')
    expect(canon(odd[0].amount)).toBe('0.25')
  })

  it('B1：提交时正在走的那一根整根不算；刚开盘那一刻提交的，这一根算（市价按开盘价）', () => {
    expect(runBar([at({ id: 'M', qty: 1, activeFrom: 1001 })], bar(100, 104, 97, 102))).toEqual([])
    expect(runBar([at({ id: 'M', qty: 1 })], bar(100, 104, 97, 102))).toEqual(['M:100x1t@1000'])
  })

  it('B2：市价按路径点的价吃路径点的量，滑点买加卖减', () => {
    // 量 10，每点 2.5。路径 O100 L97 H104 C102。买 6：2.5@100、2.5@97、1@104
    expect(runBar([at({ id: 'M', qty: 6 })], bar(100, 104, 97, 102, 10))).toEqual([
      'M:100x2.5t@1000',
      'M:97x2.5t@21000',
      'M:104x1t@41000',
    ])
    // 最小价位 1，滑点 2 跳：卖 1 → 100 − 2 = 98
    expect(
      runBar([at({ id: 'S', side: 'sell', qty: 1 })], bar(100, 104, 97, 102), { ...RULES, slippageTicks: 2 }),
    ).toEqual(['S:98x1t@1000'])
  })

  it('B3：限价穿过才成交，按委托价（maker）；刚好等于最低价不成交，设了触价就成交才成交', () => {
    // 买限价 98：路径 100→97 穿过 → 98，在第一个极值点（21000）
    expect(runBar([at({ id: 'B', type: 'limit', qty: 1, limit: 98 })], bar(100, 104, 97, 102))).toEqual([
      'B:98x1m@21000',
    ])
    // 买限价 97 = 最低价：不成交；触价就成交：成交
    expect(runBar([at({ id: 'B', type: 'limit', qty: 1, limit: 97 })], bar(100, 104, 97, 102))).toEqual([])
    expect(
      runBar([at({ id: 'B', type: 'limit', qty: 1, limit: 97 })], bar(100, 104, 97, 102), {
        ...RULES,
        limitTouchFills: true,
      }),
    ).toEqual(['B:97x1m@21000'])
  })

  it('B4：止损按触发价成交，不按极值；开盘就跳过触发价的按开盘价', () => {
    // 买止损 103，路径 O100 L97 H104：97→104 这一段到了 103 → 按 103（不是 104），在第二个极值点
    expect(runBar([at({ id: 'S', type: 'stop', qty: 1, stop: 103 })], bar(100, 104, 97, 102))).toEqual([
      'S:103x1t@41000',
    ])
    // 买止损 98，开盘 100 已经越过 → 按开盘价 100
    expect(runBar([at({ id: 'S', type: 'stop', qty: 1, stop: 98 })], bar(100, 104, 97, 102))).toEqual(['S:100x1t@1000'])
    // 卖止损 98，滑点 1 跳：100→97 这一段到了 98 → 98 − 1 = 97
    expect(
      runBar([at({ id: 'S', side: 'sell', type: 'stop', qty: 1, stop: 98 })], bar(100, 104, 97, 102), {
        ...RULES,
        slippageTicks: 1,
      }),
    ).toEqual(['S:97x1t@21000'])
  })

  it('B5：止损限价从触发的价起按限价走', () => {
    // 买，触发 103、限价 103.5：97→104 这一段在 103 触发，触发时 103 已经低于限价 → 吃单，按 103
    expect(
      runBar([at({ id: 'S', type: 'stop_limit', qty: 1, stop: 103, limit: 103.5 })], bar(100, 104, 97, 102)),
    ).toEqual(['S:103x1t@41000'])
    // 买，触发 103、限价 102：从 103 起往上走，一直不低于 102 → 这一根不成交
    expect(
      runBar([at({ id: 'S', type: 'stop_limit', qty: 1, stop: 103, limit: 102 })], bar(100, 104, 97, 102)),
    ).toEqual([])
  })

  it('B6：互斥的止盈与止损同在这一根的范围里，止盈这一根不成交，止损先走', () => {
    // 多头的两张出场单：止盈卖限价 103、止损卖止损 98。开100 高104 低97：两张都在范围里。
    // 路径 O L H：100→97 先到止损 98 → 98；止盈不参与（哪怕它的价位在路径上也到过）
    const tp = at({ id: 'TP', side: 'sell', type: 'limit', qty: 1, limit: 103 })
    const sl = at({ id: 'SL', side: 'sell', type: 'stop', qty: 1, stop: 98 })
    const rivals = (one: EngineOrder) => (one === tp ? [sl] : one === sl ? [tp] : [])
    expect(runBar([tp, sl], bar(100, 104, 97, 102), RULES, undefined, rivals)).toEqual(['SL:98x1t@21000'])
    // 路径先到止盈的一根（开100 高104 低98.5，离高 4 > 离低 1.5 → O L H，但止损 98 不在范围里）：止盈照常成交
    const tp2 = at({ id: 'TP', side: 'sell', type: 'limit', qty: 1, limit: 103 })
    const sl2 = at({ id: 'SL', side: 'sell', type: 'stop', qty: 1, stop: 98 })
    const rivals2 = (one: EngineOrder) => (one === tp2 ? [sl2] : one === sl2 ? [tp2] : [])
    expect(runBar([tp2, sl2], bar(100, 104, 98.5, 102), RULES, undefined, rivals2)).toEqual(['TP:103x1m@41000'])
  })

  it('B7、B8：入场单在这一段成交，它的出场单从下一个路径点起才有额度', () => {
    // 入场买限价 99，出场卖止损 98（额度 = 入场已成交 − 出场已成交）。路径 O100 L97 H104 C102。
    // 100→97：入场按 99 成交；止损这一点开始时额度 0，不触发。97→104：止损额度 1，这一段起点 97 已经在 98 以下 → 按起点 97
    const entry = at({ id: 'E', type: 'limit', qty: 1, limit: 99, seq: 1 })
    const exit = at({ id: 'X', side: 'sell', type: 'stop', qty: 1, stop: 98, seq: 2 })
    const room = (one: EngineOrder) => (one === exit ? entry.filled.minus(exit.filled) : remaining(one))
    expect(runBar([entry, exit], bar(100, 104, 97, 102), RULES, room)).toEqual(['E:99x1m@21000', 'X:97x1t@41000'])
  })

  it('开盘点的量被市价单吃光：限价不再当吃单，按自己的 100 成交，不按 90', () => {
    const market = at({ id: 'M', qty: 2, seq: 1 })
    const limit = at({ id: 'L', type: 'limit', qty: 1, limit: 100, seq: 2 })
    expect(runBar([market, limit], bar(110, 140, 90, 130, 4)).filter((fill) => fill.startsWith('L'))).toEqual([
      expect.stringMatching(/^L:100x1m@/),
    ])
  })

  it('一个点的量只有一份：止损先吃，其余按提交次序', () => {
    // 量 4，每点 1。买限价 101（seq 1）与买止损 100（seq 2）都在开盘点到价：止损先吃开盘点的 1；限价那一刻没吃到，从此挂着，下一个点按 101 成交
    const limit = at({ id: 'L', type: 'limit', qty: 1, limit: 101, seq: 1 })
    const stop = at({ id: 'S', type: 'stop', qty: 1, stop: 100, seq: 2 })
    expect(runBar([limit, stop], bar(100, 104, 97, 102, 4))).toEqual(['S:100x1t@1000', 'L:101x1m@21000'])
  })
})
