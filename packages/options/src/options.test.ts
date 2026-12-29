// SPDX-License-Identifier: AGPL-3.0-only
// 金样例（#2448 正文）：数由独立的 Python 按 Black-76 公式算出，Delta、Gamma、Vega、Theta、Vanna、Volga 用差分核过。
// 这些测试是「公式写错就会红」的正面证明：每一项希腊值都逐位对样例，不是只看符号。
import { describe, expect, it } from 'vite-plus/test'
import {
  butterfly,
  dealerGamma,
  deltaHedge,
  expiryProfile,
  gammaFlip,
  greeks,
  higherGreeks,
  impliedVol,
  MIN_VOL,
  positionGreeks,
  positionPnl,
  price,
  realizedVol,
  riskReversal,
  scenarioGrid,
  toSettle,
  volAtDelta,
  type Black76Input,
  type ChainInput,
  type Leg,
} from './index.ts'
import { toNumber } from './exact.ts'
import { rawGreeks } from './black76.ts'
import { normCdf } from './normal.ts'

const DAY = 1 / 365

type Golden = Black76Input & { price: number; delta: number; gamma: number; vega: number; theta: number }

const GOLDEN: Golden[] = [
  {
    forward: 100000,
    strike: 100000,
    years: 30 * DAY,
    rate: 0,
    vol: 0.5,
    kind: 'call',
    price: 5713.767509,
    delta: 0.52856884,
    gamma: 2.775942e-5,
    vega: 11407.980721,
    theta: -95.066506,
  },
  {
    forward: 100000,
    strike: 110000,
    years: 30 * DAY,
    rate: 0,
    vol: 0.6,
    kind: 'call',
    price: 3270.260505,
    delta: 0.31986569,
    gamma: 2.078591e-5,
    vega: 10250.585599,
    theta: -102.505856,
  },
  {
    forward: 100000,
    strike: 90000,
    years: 7 * DAY,
    rate: 0,
    vol: 0.8,
    kind: 'put',
    price: 959.540512,
    delta: -0.15711052,
    gamma: 2.170101e-5,
    vega: 3329.469756,
    theta: -190.255415,
  },
  {
    forward: 3000,
    strike: 2500,
    years: 90 * DAY,
    rate: 0.05,
    vol: 0.7,
    kind: 'put',
    price: 177.574375,
    delta: -0.23951701,
    gamma: 2.961211e-4,
    vega: 460.001764,
    theta: -1.76457,
  },
  {
    forward: 100000,
    strike: 100000,
    years: 1 * DAY,
    rate: 0,
    vol: 0.45,
    kind: 'call',
    price: 939.649978,
    delta: 0.50469825,
    gamma: 1.693612e-4,
    vega: 2088.014526,
    theta: -469.803268,
  },
]

const input = (row: Golden): Black76Input => ({
  forward: row.forward,
  strike: row.strike,
  years: row.years,
  rate: row.rate,
  vol: row.vol,
  kind: row.kind,
})

describe('正态分布', () => {
  it('累积分布对到 1e-12', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 15)
    // 标准表值。
    expect(Math.abs(normCdf(1) - 0.8413447460685429)).toBeLessThan(1e-12)
    expect(Math.abs(normCdf(-1.96) - 0.024997895148220435)).toBeLessThan(1e-12)
    expect(Math.abs(normCdf(3) - 0.9986501019683699)).toBeLessThan(1e-12)
    // 级数与连分式的分界两侧连续（x/√2 = 2.5 处）。
    const edge = 2.5 * Math.SQRT2
    expect(Math.abs(normCdf(edge + 1e-9) - normCdf(edge - 1e-9))).toBeLessThan(1e-11)
    // 尾部不丢相对精度。
    expect(Math.abs(normCdf(-6) / 9.865876450376946e-10 - 1)).toBeLessThan(1e-9)
  })
})

describe('Black-76 金样例', () => {
  it.each(GOLDEN)('价格与一阶希腊值 F=$forward K=$strike σ=$vol $kind', (row) => {
    expect(Math.abs(price(input(row))! - row.price)).toBeLessThan(1e-6)
    const g = greeks(input(row))!
    expect(Math.abs(g.delta - row.delta)).toBeLessThan(1e-8)
    expect(Math.abs(g.gamma / row.gamma - 1)).toBeLessThan(1e-6)
    expect(Math.abs(g.vega - row.vega)).toBeLessThan(1e-6)
    expect(Math.abs(g.theta - row.theta)).toBeLessThan(1e-6)
    // Black-76 的 Rho = −T × 价格。
    expect(g.rho).toBeCloseTo(-row.years * row.price, 6)
  })

  it.each(GOLDEN)('由价格反解回波动率 F=$forward K=$strike σ=$vol $kind', (row) => {
    const solved = impliedVol({ ...input(row), price: row.price })
    expect(solved.ok).toBe(true)
    if (solved.ok) expect(Math.abs(solved.value - row.vol)).toBeLessThan(1e-6)
  })

  it('看涨看跌平价：C − P = e^(−rT)·(F − K)', () => {
    const base = { forward: 100000, strike: 110000, years: 30 * DAY, rate: 0, vol: 0.6 }
    expect(price({ ...base, kind: 'call' })! - price({ ...base, kind: 'put' })!).toBeCloseTo(-10000, 6)
    const discounted = { forward: 3000, strike: 2500, years: 90 * DAY, rate: 0.05, vol: 0.7 }
    expect(price({ ...discounted, kind: 'call' })! - price({ ...discounted, kind: 'put' })!).toBeCloseTo(
      Math.exp(-0.05 * 90 * DAY) * 500,
      8,
    )
  })

  it('换成结算币种：除以远期价', () => {
    expect(toSettle(price(input(GOLDEN[0]))!, 100000)).toBeCloseTo(0.05713768, 8)
  })

  it('二阶希腊值', () => {
    const expected = [
      { vanna: 0.0570399, volga: -117.2053, charm: -0.00047533 },
      { vanna: 0.38143773, volga: 5118.6183, charm: -0.00381438 },
      { vanna: -0.26915633, volga: 3751.2823, charm: 0.01538036 },
    ]
    expected.forEach((want, index) => {
      const got = higherGreeks(input(GOLDEN[index]))!
      expect(Math.abs(got.vanna - want.vanna)).toBeLessThan(1e-8)
      expect(Math.abs(got.volga - want.volga)).toBeLessThan(1e-4)
      expect(Math.abs(got.charm - want.charm)).toBeLessThan(1e-8)
    })
  })

  it('Charm 带利率时与差分一致（看跌，r = 5%）', () => {
    const row = input(GOLDEN[3])
    const step = DAY / 1000
    const numeric =
      ((greeks({ ...row, years: row.years - step })!.delta - greeks({ ...row, years: row.years + step })!.delta) / 2) *
      1000
    expect(Math.abs(higherGreeks(row)!.charm - numeric)).toBeLessThan(1e-9)
  })

  it('已到期：价格是内在价值，希腊值除 Delta 外为 0', () => {
    const expired = { forward: 105000, strike: 100000, years: 0, rate: 0, vol: 0.5 }
    expect(price({ ...expired, kind: 'call' })).toBe(5000)
    expect(price({ ...expired, kind: 'put' })).toBe(0)
    expect(greeks({ ...expired, kind: 'call' })).toEqual({ delta: 1, gamma: 0, vega: 0, theta: 0, rho: 0 })
    expect(greeks({ ...expired, kind: 'put' })!.delta).toBe(0)
    expect(higherGreeks({ ...expired, kind: 'call' })).toEqual({ vanna: 0, volga: 0, charm: 0 })
  })

  it('不合法的输入给 null，不给 0', () => {
    expect(price({ forward: 0, strike: 100, years: 1, rate: 0, vol: 0.5, kind: 'call' })).toBeNull()
    expect(price({ forward: 100, strike: Number.NaN, years: 1, rate: 0, vol: 0.5, kind: 'call' })).toBeNull()
  })
})

describe('反解隐含波动率的失败', () => {
  const base = { forward: 100000, strike: 90000, years: 30 * DAY, rate: 0, kind: 'call' as const }
  it('低于内在价值', () => {
    expect(impliedVol({ ...base, price: 9999 })).toEqual({ ok: false, reason: 'below-intrinsic' })
    expect(impliedVol({ ...base, price: 10000 })).toEqual({ ok: false, reason: 'below-intrinsic' })
  })
  it('高于上界（看涨不会比远期价贵）', () => {
    expect(impliedVol({ ...base, price: 100000 })).toEqual({ ok: false, reason: 'above-bound' })
  })
  it('已到期', () => {
    expect(impliedVol({ ...base, years: 0, price: 10500 })).toEqual({ ok: false, reason: 'expired' })
  })
  it('输入不是数', () => {
    expect(impliedVol({ ...base, price: Number.NaN })).toEqual({ ok: false, reason: 'bad-input' })
  })
})

const straddle = (): Leg[] => [
  {
    type: 'option',
    forwardRatio: 1,
    kind: 'call',
    strike: 100000,
    years: 30 * DAY,
    vol: 0.5,
    side: 1,
    quantity: 1,
    multiplier: 1,
    entryPrice: 5713.767509,
  },
  {
    type: 'option',
    forwardRatio: 1,
    kind: 'put',
    strike: 100000,
    years: 30 * DAY,
    vol: 0.5,
    side: 1,
    quantity: 1,
    multiplier: 1,
    entryPrice: 5713.767509,
  },
]

describe('仓位：买入跨式（#2450 金样例）', () => {
  const now = { spot: 100000, rate: 0 }

  it('现在的盈亏是 0，合计 Delta 与 Vega', () => {
    expect(Math.abs(positionPnl(straddle(), now)!)).toBeLessThan(1e-6)
    const total = positionGreeks(straddle(), now)!
    expect(Math.abs(total.delta - 0.05713768)).toBeLessThan(1e-8)
    expect(Math.abs(total.vega - 2 * 11407.980721)).toBeLessThan(1e-5)
  })

  it('把一条腿的方向写反，合计 Delta 就不对', () => {
    const legs = straddle()
    const flipped: Leg[] = [legs[0], { ...legs[1], side: -1 }]
    expect(Math.abs(positionGreeks(flipped, now)!.delta - 1)).toBeLessThan(1e-8)
  })

  it('到期盈亏：两个盈亏平衡点、最大亏损、盈利无界', () => {
    const profile = expiryProfile(straddle())
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.breakevens).toHaveLength(2)
    expect(profile.value.breakevens[0]).toBeCloseTo(88572.464982, 5)
    expect(profile.value.breakevens[1]).toBeCloseTo(111427.535018, 5)
    expect(profile.value.maxLoss).toBeCloseTo(-11427.535018, 5)
    expect(profile.value.maxProfit).toBe('unbounded')
  })

  it('情景网格：不动那一格是 0，现价 +10% 那一格是 3123.332545', () => {
    const grid = scenarioGrid(straddle(), now, [-0.1, 0, 0.1], [-0.1, 0, 0.1])
    expect(grid).toHaveLength(3)
    expect(grid[0]).toHaveLength(3)
    expect(Math.abs(grid[1][1]!.pnl)).toBeLessThan(1e-6)
    expect(Math.abs(grid[2][1]!.pnl - 3123.332545)).toBeLessThan(1e-5)
    // 买入跨式是多 Vega：波动率加 10 点比减 10 点赚得多。
    expect(grid[1][2]!.pnl).toBeGreaterThan(0)
    expect(grid[1][0]!.pnl).toBeLessThan(0)
    expect(Math.abs(grid[1][1]!.delta - 0.05713768)).toBeLessThan(1e-8)
  })

  it('情景把波动率平移到非正：按 MIN_VOL 算，与明确取 MIN_VOL 的那一格相等', () => {
    // 契约（types.ts 的 Scenario.volShift 与 PR 的「兜底」）：平移后非正的波动率按 MIN_VOL 估值，
    // 即 σ→0 的极限——折现内在价值附近，不当作算不出来（#2457 审查）。
    // 撤掉 optionInput 里的下限这条测试就红：−0.7 那格会按内在价值算，与 MIN_VOL 那格差出权利金的量级。
    const far = scenarioGrid(straddle(), now, [0], [-0.7])[0][0]!
    const floor = scenarioGrid(straddle(), now, [0], [MIN_VOL - 0.5])[0][0]!
    expect(Math.abs(far.pnl - floor.pnl)).toBeLessThan(1e-9)
    expect(Math.abs(far.delta - floor.delta)).toBeLessThan(1e-12)
    expect(Math.abs(far.vega - floor.vega)).toBeLessThan(1e-9)
  })

  it('时间推进到到期日：当前盈亏等于到期盈亏', () => {
    for (const spot of [80000, 100000, 125000]) {
      const atExpiry = positionPnl(straddle(), { spot, rate: 0, yearsForward: 30 * DAY })
      expect(atExpiry).toBeCloseTo(Math.abs(spot - 100000) - 11427.535018, 6)
    }
  })
})

describe('仓位：其他形状', () => {
  it('卖出看涨：最大亏损无界，最大盈利是权利金', () => {
    const legs: Leg[] = [
      {
        type: 'option',
        forwardRatio: 1,
        kind: 'call',
        strike: 110000,
        years: 30 * DAY,
        vol: 0.6,
        side: -1,
        quantity: 2,
        multiplier: 0.01,
        entryPrice: 3270.260505,
      },
    ]
    const profile = expiryProfile(legs)
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.maxLoss).toBe('unbounded')
    expect(profile.value.maxProfit).toBeCloseTo(2 * 0.01 * 3270.260505, 8)
    expect(profile.value.breakevens).toHaveLength(1)
    expect(profile.value.breakevens[0]).toBeCloseTo(113270.260505, 5)
  })

  it('牛市看涨价差：盈亏都有界，一个盈亏平衡点', () => {
    const legs: Leg[] = [
      {
        type: 'option',
        forwardRatio: 1,
        kind: 'call',
        strike: 100000,
        years: 30 * DAY,
        vol: 0.5,
        side: 1,
        quantity: 1,
        multiplier: 1,
        entryPrice: 5713.767509,
      },
      {
        type: 'option',
        forwardRatio: 1,
        kind: 'call',
        strike: 110000,
        years: 30 * DAY,
        vol: 0.6,
        side: -1,
        quantity: 1,
        multiplier: 1,
        entryPrice: 3270.260505,
      },
    ]
    const debit = 5713.767509 - 3270.260505
    const profile = expiryProfile(legs)
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.maxLoss).toBeCloseTo(-debit, 6)
    expect(profile.value.maxProfit).toBeCloseTo(10000 - debit, 6)
    expect(profile.value.breakevens).toHaveLength(1)
    expect(profile.value.breakevens[0]).toBeCloseTo(100000 + debit, 5)
  })

  it('保护性看跌（现货加买看跌）：盈亏平衡点在最高行权价之上也找得到', () => {
    const legs: Leg[] = [
      { type: 'linear', side: 1, quantity: 1, multiplier: 1, entryPrice: 100000 },
      {
        type: 'option',
        forwardRatio: 1,
        kind: 'put',
        strike: 90000,
        years: 7 * DAY,
        vol: 0.8,
        side: 1,
        quantity: 1,
        multiplier: 1,
        entryPrice: 959.540512,
      },
    ]
    const profile = expiryProfile(legs)
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.breakevens).toHaveLength(1)
    expect(profile.value.breakevens[0]).toBeCloseTo(100959.540512, 5)
    expect(profile.value.maxLoss).toBeCloseTo(-10959.540512, 5)
    expect(profile.value.maxProfit).toBe('unbounded')
  })

  it('线性腿的盈亏平衡点恰好在最末取样点上时也收得到', () => {
    // 开仓价 2 的线性多头：到期盈亏是 现价 − 2，没有行权价，取样点只有 [0⁺, 2]，
    // 盈亏平衡点 2 落在最末一个取样点上；区间循环只收每段左端点，这里必须补收（#2457 审查）。
    const legs: Leg[] = [{ type: 'linear', side: 1, quantity: 1, multiplier: 1, entryPrice: 2 }]
    const profile = expiryProfile(legs)
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.breakevens).toEqual([2])
    expect(profile.value.maxLoss).toBeCloseTo(-2, 10)
    expect(profile.value.maxProfit).toBe('unbounded')
  })

  it('到期日不止一个：到期盈亏的形状没有定义', () => {
    const legs = straddle()
    const putLeg = legs[1]
    // 先收窄再平铺：Leg 是看涨看跌期权与线性腿的联合，直接 {...legs[1], years} 会被按线性腿判多余属性。
    const calendar: Leg[] = [legs[0], putLeg.type === 'option' ? { ...putLeg, years: 60 * DAY } : putLeg]
    expect(expiryProfile(calendar)).toEqual({ ok: false, reason: 'mixed-expiries' })
  })

  it('线性腿的 Delta 是数量 × 乘数 × 方向，其余为 0', () => {
    const legs: Leg[] = [{ type: 'linear', side: -1, quantity: 3, multiplier: 0.01, entryPrice: 100000 }]
    expect(positionGreeks(legs, { spot: 100000, rate: 0 })).toEqual({ delta: -0.03, gamma: 0, vega: 0, theta: 0 })
    expect(positionPnl(legs, { spot: 99000, rate: 0 })).toBeCloseTo(30, 10)
  })

  it('对冲数量按整张取整，并给出剩下的 Delta', () => {
    // 合计 Delta 0.0571、永续一张 0.01 个币：卖 6 张，还剩 −0.0029。
    const hedge = deltaHedge(0.05713768, 0.01)!
    expect(hedge.contracts).toBe(-6)
    expect(hedge.residualDelta).toBeCloseTo(-0.00286232, 8)
    expect(deltaHedge(0.004, 0.01)).toEqual({ contracts: 0, residualDelta: 0.004 })
  })
})

// 微笑夹具（#2448 第 5b 条、#2449 金样例）：σ(K) = 0.50 − 0.20·m + 0.80·m²，m = ln(K/F)。
const smileVol = (strike: number): number => {
  const m = Math.log(strike / 100000)
  return 0.5 - 0.2 * m + 0.8 * m * m
}
const STRIKES = [80000, 85000, 90000, 95000, 100000, 105000, 110000, 115000, 120000]

describe('偏度读数（#2449 金样例）', () => {
  const points = (kind: 'call' | 'put') =>
    STRIKES.map((strike) => {
      const vol = smileVol(strike)
      return { vol, delta: greeks({ forward: 100000, strike, years: 30 * DAY, rate: 0, vol, kind })!.delta }
    })

  it('夹具本身：三个行权价的 σ 与 Delta', () => {
    expect(smileVol(80000)).toBeCloseTo(0.584463, 6)
    expect(smileVol(110000)).toBeCloseTo(0.488205, 6)
    expect(points('call')[6].delta).toBeCloseTo(0.270607, 6)
    expect(points('put')[2].delta).toBeCloseTo(-0.220818, 6)
  })

  it('25Δ 风险逆转 −0.037418，蝶式 0.006798', () => {
    const call = volAtDelta(points('call'), 0.25)
    const put = volAtDelta(points('put'), -0.25)
    expect(call).toMatchObject({ ok: true })
    expect(put).toMatchObject({ ok: true })
    if (call.ok) expect(call.value).toBeCloseTo(0.488089, 6)
    if (put.ok) expect(put.value).toBeCloseTo(0.525507, 6)
    const rr = riskReversal(points('call'), points('put'))
    const bf = butterfly(points('call'), points('put'), 0.5)
    expect(rr.ok && Math.abs(rr.value - -0.037418) < 1e-6).toBe(true)
    expect(bf.ok && Math.abs(bf.value - 0.006798) < 1e-6).toBe(true)
  })

  it('25Δ 落在报价范围之外：不外推', () => {
    const narrow = (kind: 'call' | 'put') => points(kind).slice(3, 6)
    expect(riskReversal(narrow('call'), narrow('put'))).toEqual({ ok: false, reason: 'out-of-range' })
    expect(butterfly(narrow('call'), narrow('put'), 0.5)).toEqual({ ok: false, reason: 'out-of-range' })
    expect(volAtDelta([], 0.25)).toEqual({ ok: false, reason: 'out-of-range' })
  })
})

describe('做市商 Gamma 敞口（#2451 金样例）', () => {
  const OPEN_INTEREST: [number, number][] = [
    [10, 400],
    [20, 600],
    [50, 900],
    [120, 700],
    [500, 500],
    [800, 150],
    [900, 60],
    [600, 20],
    [400, 10],
  ]
  const chain: ChainInput = {
    years: 30 * DAY,
    rate: 0,
    multiplier: 0.01,
    strikes: STRIKES.map((strike, index) => ({
      strike,
      vol: smileVol(strike),
      callOpenInterest: OPEN_INTEREST[index][0],
      putOpenInterest: OPEN_INTEREST[index][1],
    })),
  }

  it('九个行权价与合计', () => {
    const { byStrike, total } = dealerGamma(chain, 100000)!
    const expected = [-3409.72, -7931.99, -16600.46, -14406.48, 0, 17695.51, 19866.1, 10742.11, 5214.22]
    expected.forEach((want, index) => expect(Math.abs(byStrike[index] - want)).toBeLessThan(0.01))
    expect(Math.abs(total - 11169.3)).toBeLessThan(0.01)
  })

  it('零 Gamma 位 97559.68', () => {
    const flip = gammaFlip(chain, 80000, 120000)
    expect(flip.ok).toBe(true)
    if (flip.ok) expect(Math.abs(flip.value - 97559.68)).toBeLessThan(0.01)
  })

  it('区间里不翻转：带原因的失败', () => {
    const callsOnly: ChainInput = { ...chain, strikes: chain.strikes.map((row) => ({ ...row, putOpenInterest: 0 })) }
    expect(gammaFlip(callsOnly, 80000, 120000)).toEqual({ ok: false, reason: 'no-sign-change' })
    expect(gammaFlip(chain, 99000, 120000)).toEqual({ ok: false, reason: 'no-sign-change' })
    expect(gammaFlip(chain, 120000, 80000)).toEqual({ ok: false, reason: 'bad-input' })
  })
  it('整条链看涨看跌持仓相抵：全区间无敞口不是翻转', () => {
    // 一个行权价、看涨看跌持仓各 5：任何现价下合计敞口都是 0。敞口为零不是「由负转正」，
    // 按 #2448 的不变号契约带原因失败，不能报成功还给出区间端点（#2457 审查）。
    const balanced: ChainInput = {
      strikes: [{ strike: 100, vol: 0.5, callOpenInterest: 5, putOpenInterest: 5 }],
      years: 1,
      rate: 0,
      multiplier: 1,
    }
    expect(gammaFlip(balanced, 90, 110)).toEqual({ ok: false, reason: 'no-sign-change' })
  })
})

describe('已实现波动率（#2452 金样例）', () => {
  const closes = [100, 102, 101, 105, 103, 104]
  it('样本标准差（除以 n − 1）乘 √年化天数', () => {
    const crypto = realizedVol(closes, 365)
    const equity = realizedVol(closes, 252)
    expect(crypto.ok && Math.abs(crypto.value - 0.44326928) < 1e-8).toBe(true)
    expect(equity.ok && Math.abs(equity.value - 0.44326928 * Math.sqrt(252 / 365)) < 1e-8).toBe(true)
  })
  it('价格不变是 0，不是失败', () => {
    expect(realizedVol([5, 5, 5, 5], 365)).toEqual({ ok: true, value: 0 })
  })
  it('样本太少或有非正的价格：带原因的失败', () => {
    expect(realizedVol([100, 101], 365)).toEqual({ ok: false, reason: 'too-few-samples' })
    expect(realizedVol([100, 0, 101], 365)).toEqual({ ok: false, reason: 'bad-input' })
  })
})

/** 到期盈亏在密网格上的极值：独立于 expiryProfile 的分段线性推导，直接逐点取最大最小。 */
const gridExtremes = (legs: Leg[], years: number): { max: number; min: number } => {
  let max = -Infinity
  let min = Infinity
  for (let spot = 0.5; spot <= 400; spot += 0.5) {
    const pnl = positionPnl(legs, { spot, rate: 0, yearsForward: years })!
    max = Math.max(max, pnl)
    min = Math.min(min, pnl)
  }
  return { max, min }
}

const call = (strike: number, contracts: number, entryPrice: number, multiplier = 0.01): Leg => ({
  type: 'option',
  kind: 'call',
  strike,
  years: 0.1,
  vol: 0.5,
  forwardRatio: 1,
  side: contracts > 0 ? 1 : -1,
  quantity: Math.abs(contracts),
  multiplier,
  entryPrice,
})

describe('#2457 审查：净敞口抵消后的有界仓位', () => {
  it.each([1, -1]!)('三条看涨腿净张数为零，两端都有界（方向 %s）', (flip) => {
    const legs = [call(90, 10 * flip, 14), call(100, 20 * flip, 8), call(110, -30 * flip, 4)]
    const profile = expiryProfile(legs)
    const grid = gridExtremes(legs, 0.1)
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.maxProfit).toBeCloseTo(grid.max, 9)
    expect(profile.value.maxLoss).toBeCloseTo(grid.min, 9)
    expect(profile.value.breakevens).toHaveLength(1)
    expect(positionPnl(legs, { spot: profile.value.breakevens[0], rate: 0, yearsForward: 0.1 })).toBeCloseTo(0, 9)
  })

  it('拐点上的盈亏只剩浮点残差时算盈亏平衡点，不多给也不少给', () => {
    // 权利金净支出 0.1×2 + 0.2×1.5 = 0.5；现价 95 处内在价值 0.1×5 = 0.5，正好打平，100 以上恒亏 1。
    // 浮点下 95 处留下约 −5e-17 的残差，那不是亏损。
    const legs = [call(90, 1, 2, 0.1), call(100, 1, 1.5, 0.2), call(95, -1, 0, 0.3)]
    const profile = expiryProfile(legs)
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.maxProfit).toBe(0.5 - 0.5)
    expect(profile.value.maxLoss).toBeCloseTo(-1, 12)
    expect(profile.value.breakevens).toEqual([95])
  })

  it('远期价远低于现价时下界仍算得出', () => {
    const legs = [{ ...call(100, 1, 5), forwardRatio: 0.25 } as Leg]
    const profile = expiryProfile(legs)
    expect(profile.ok && profile.value.maxLoss).toBeCloseTo(-0.05, 12)
  })
})

describe('#2457 审查：远期价比例必须给出', () => {
  // @ts-expect-error 期权腿少了 forwardRatio 必须过不了类型检查。
  const missing: Leg = {
    type: 'option',
    kind: 'call',
    strike: 100,
    years: 1,
    vol: 0.5,
    side: 1,
    quantity: 1,
    multiplier: 0.01,
    entryPrice: 5,
  }

  it('运行时缺了它：不当成 1，给 null 与带原因的失败', () => {
    expect(positionPnl([missing], { spot: 100, rate: 0 })).toBeNull()
    expect(positionGreeks([missing], { spot: 100, rate: 0 })).toBeNull()
    expect(expiryProfile([missing])).toEqual({ ok: false, reason: 'bad-input' })
  })
})

describe('#2457 审查：零 Gamma 位只认由负转正', () => {
  const chainOf = (low: [number, number], high: [number, number]): ChainInput => ({
    years: 30 * DAY,
    rate: 0,
    multiplier: 1,
    strikes: [
      { strike: 90, vol: 0.5, callOpenInterest: low[0], putOpenInterest: low[1] },
      { strike: 110, vol: 0.5, callOpenInterest: high[0], putOpenInterest: high[1] },
    ],
  })

  it('由正转负是失败，镜像的链能找到', () => {
    const falling = chainOf([1, 0], [0, 1])
    expect(dealerGamma(falling, 80)!.total).toBeGreaterThan(0)
    expect(dealerGamma(falling, 120)!.total).toBeLessThan(0)
    expect(gammaFlip(falling, 80, 120)).toEqual({ ok: false, reason: 'no-sign-change' })
    const rising = gammaFlip(chainOf([0, 1], [1, 0]), 80, 120)
    expect(rising.ok).toBe(true)
    if (!rising.ok) return
    expect(dealerGamma(chainOf([0, 1], [1, 0]), rising.value - 0.01)!.total).toBeLessThan(0)
    expect(dealerGamma(chainOf([0, 1], [1, 0]), rising.value + 0.01)!.total).toBeGreaterThan(0)
  })

  it('敞口算不出来是输入错误', () => {
    const broken = chainOf([0, 1], [Number.NaN, 0])
    expect(gammaFlip(broken, 80, 120)).toEqual({ ok: false, reason: 'bad-input' })
    expect(gammaFlip(chainOf([0, 1], [1, 0]), 80, Infinity)).toEqual({ ok: false, reason: 'bad-input' })
  })
})

describe('#2457 审查：零波动率极限、已到期、无效输入分开', () => {
  const states = [
    { name: '实值看涨', forward: 110, strike: 100, kind: 'call' as const },
    { name: '虚值看涨', forward: 90, strike: 100, kind: 'call' as const },
    { name: '实值看跌', forward: 90, strike: 100, kind: 'put' as const },
    { name: '平值看涨', forward: 100, strike: 100, kind: 'call' as const },
    { name: '平值看跌', forward: 100, strike: 100, kind: 'put' as const },
  ]

  it.each(states)('vol = 0 是 σ→0 的极限（$name）', ({ forward, strike, kind }) => {
    const zero: Black76Input = { forward, strike, years: 1, rate: 0.05, vol: 0, kind }
    const near = { ...zero, vol: 1e-7 }
    const g = rawGreeks(zero)
    const h = 1e-6
    // Delta 与 Rho、Theta 对价格的差分核。平值处两侧斜率不等，中心差分给的正是一半，与极限一致。
    expect(g.delta).toBeCloseTo(
      (price({ ...near, forward: forward + h })! - price({ ...near, forward: forward - h })!) / (2 * h),
      4,
    )
    expect(g.rho).toBeCloseTo((price({ ...zero, rate: 0.05 + h })! - price({ ...zero, rate: 0.05 - h })!) / (2 * h), 5)
    expect(g.theta).toBeCloseTo(
      (price({ ...zero, years: 1 - h })! - price({ ...zero, years: 1 + h })!) / (2 * h) / 365,
      7,
    )
    // Vega 是波动率从 0 往上的单侧差分。
    expect(g.vega).toBeCloseTo((price({ ...zero, vol: h })! - price(zero)!) / h, 4)
    const higher = higherGreeks(zero)!
    const limit = higherGreeks(near)!
    expect(higher.vanna).toBeCloseTo(limit.vanna, 4)
    expect(higher.volga).toBeCloseTo(limit.volga, 4)
    expect(higher.charm).toBeCloseTo(limit.charm, 8)
    // 平值处 Gamma 发散：公开函数整组给 null，其余各项的极限在内部函数上核过。
    if (forward === strike) expect(greeks(zero)).toBeNull()
    else expect(greeks(zero)).toEqual(g)
  })

  it('零波动率下看涨看跌平价', () => {
    const base = { forward: 110, strike: 100, years: 1, rate: 0.05, vol: 0 }
    const c = greeks({ ...base, kind: 'call' })!
    const p = greeks({ ...base, kind: 'put' })!
    expect(c.delta - p.delta).toBeCloseTo(Math.exp(-0.05), 12)
    expect(c.vega).toBe(p.vega)
  })

  it.each([
    { vol: Number.NaN },
    { vol: -0.5 },
    { vol: Infinity },
    { years: Number.NaN },
    { forward: 0 },
    { strike: Number.NaN },
    { rate: Number.NaN },
  ])('无效输入 %o：价格与全部希腊值都是 null', (bad) => {
    for (const years of [1, 0]) {
      const broken: Black76Input = { forward: 110, strike: 100, years, rate: 0.05, vol: 0.5, kind: 'call', ...bad }
      expect([price(broken), greeks(broken), higherGreeks(broken)]).toEqual([null, null, null])
    }
  })
})

describe('#2457 审查：低于 MIN_VOL 的正波动率不抬高', () => {
  const leg = (vol: number): Leg => ({ ...call(100, 1, 0, 1), years: 1, vol }) as Leg

  it('不平移时按自己的波动率估值', () => {
    const value = price({ forward: 100, strike: 100, years: 1, rate: 0, vol: 0.00005, kind: 'call' })
    expect(positionPnl([leg(0.00005)], { spot: 100, rate: 0 })).toBe(value)
    expect(positionPnl([leg(0.00005)], { spot: 100, rate: 0, volShift: 0 })).toBe(value)
  })

  it('腿的波动率本身无效时不套下限', () => {
    expect(positionPnl([leg(-0.2)], { spot: 100, rate: 0 })).toBeNull()
    expect(positionPnl([leg(Number.NaN)], { spot: 100, rate: 0 })).toBeNull()
    expect(positionGreeks([leg(-0.2)], { spot: 100, rate: 0, volShift: 0.5 })).toBeNull()
  })
})

describe('#2457 审查：无效输入带原因失败，不给 NaN 读数', () => {
  const bad = { ok: false, reason: 'bad-input' }
  const points = [
    { delta: 0.1, vol: 0.5 },
    { delta: 0.5, vol: 0.4 },
  ]

  it('已实现波动率', () => {
    for (const days of [-1, 0, Number.NaN, Infinity]) expect(realizedVol([100, 101, 99], days)).toEqual(bad)
    expect(realizedVol([100, Infinity, 99], 365)).toEqual(bad)
  })

  it('反解与偏度', () => {
    const base = { forward: 100, strike: 100, rate: 0, kind: 'call' as const, price: 5 }
    expect(impliedVol({ ...base, years: Number.NaN })).toEqual(bad)
    expect(volAtDelta(points, Number.NaN)).toEqual(bad)
    const puts = points.map((p) => ({ ...p, delta: -p.delta }))
    expect(butterfly(points, puts, Number.NaN)).toEqual(bad)
  })
})

describe('#2457 复审：归零只抹舍入误差', () => {
  const huge = 1_000_000_000_000
  it.each([1, -1])('净敞口一张不被总张数抹掉，和合并后的单腿同形（方向 %s）', (flip) => {
    const legs = [call(100, -(huge + 1) * flip, 5, 1), call(100, huge * flip, 5, 1)]
    const single = expiryProfile([call(100, -flip, 5, 1)])
    expect(expiryProfile(legs)).toEqual(single)
    expect(single).toEqual({
      ok: true,
      value: {
        breakevens: [105],
        maxProfit: flip > 0 ? 5 : 'unbounded',
        maxLoss: flip > 0 ? 'unbounded' : -5,
      },
    })
  })

  it('权利金远小于现价也是实亏，不算打平', () => {
    const put = { ...call(100_000, 1, 1e-8, 1), kind: 'put' } as Leg
    const profile = expiryProfile([put])
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.maxLoss).toBe(-1e-8)
    expect(profile.value.breakevens).toHaveLength(1)
    expect(profile.value.breakevens[0]).toBeLessThan(100_000)
    expect(profile.value.breakevens[0]).toBeCloseTo(100_000 - 1e-8, 9)
  })

  it('盈亏溢出是 bad-input，不是打平', () => {
    const legs: Leg[] = [{ type: 'linear', side: 1, quantity: 2, multiplier: 1, entryPrice: 1e308 }]
    expect(positionPnl(legs, { spot: 2, rate: 0 })).toBeNull()
    expect(expiryProfile(legs)).toEqual({ ok: false, reason: 'bad-input' })
  })
})

describe('#2457 复审：零值处要两侧符号确认方向', () => {
  const strikes = [63.76281516217733, 98.80717128619305, 105.33757425133648, 163.2316219955379]
  // 敞口在 100 处正好是 0；calls 给出哪几档只有看涨持仓，其余只有看跌。
  const chain = (calls: number[]): ChainInput => ({
    years: 1,
    rate: 0,
    multiplier: 1,
    strikes: strikes.map((strike, i) => ({
      strike,
      vol: 0.2,
      callOpenInterest: calls.includes(i) ? 1 : 0,
      putOpenInterest: calls.includes(i) ? 0 : 1,
    })),
  })
  const total = (c: ChainInput, spot: number) => dealerGamma(c, spot)!.total

  it('区间两端由负到正、中点却是正转负的穿越：带原因失败', () => {
    const c = chain([1, 3])
    expect([total(c, 99.99) > 0, total(c, 100), total(c, 100.01) < 0]).toEqual([true, 0, true])
    expect(gammaFlip(c, 50, 150)).toEqual({ ok: false, reason: 'no-sign-change' })
  })

  it('同一条链两侧的负转正穿越照样找得到', () => {
    const c = chain([1, 3])
    for (const [low, high] of [
      [50, 99],
      [101, 150],
    ] as const) {
      const flip = gammaFlip(c, low, high)
      expect(flip.ok).toBe(true)
      if (!flip.ok) continue
      expect(total(c, flip.value - 0.01)).toBeLessThan(0)
      expect(total(c, flip.value + 0.01)).toBeGreaterThan(0)
    }
  })

  it('中点正好是零且方向由负到正：返回它', () => {
    expect(gammaFlip(chain([0, 2]), 99.99, 100.01)).toEqual({ ok: true, value: 100 })
  })
})

describe('#2457 三审：到期盈亏按十进制精确算，是否打平就是精确等于零', () => {
  it('看涨价差 100 / 100.1：打平从拐点 100.1 起，不是辅助采样价', () => {
    const profile = expiryProfile([call(100, 1, 0.15, 1), call(100.1, -1, 0.05, 1)])
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.breakevens).toEqual([100.1])
    expect(profile.value.maxProfit).toBe(0)
    expect(profile.value.maxLoss).toBe(-0.1)
  })

  const linear = (side: 1 | -1, quantity: number): Leg => ({
    type: 'linear',
    side,
    quantity,
    multiplier: 1,
    entryPrice: 1,
  })
  it.each([1, -1] as const)('2^49 对 2^49 + 1 张净一张，和单张同形（方向 %s）', (side) => {
    const net = [linear(side, 2 ** 49), linear(-side as 1 | -1, 2 ** 49 + 1)]
    const single = expiryProfile([linear(-side as 1 | -1, 1)])
    expect(expiryProfile(net)).toEqual(single)
    expect(single).toEqual({
      ok: true,
      value: {
        breakevens: [1],
        maxProfit: side > 0 ? 1 : 'unbounded',
        maxLoss: side > 0 ? 'unbounded' : -1,
      },
    })
  })

  it('远期价比例 2 的看跌：现价 50000 处实亏一点权利金，不是打平', () => {
    const put = { ...call(100_000, 1, 2 ** -34, 1), kind: 'put', forwardRatio: 2 } as Leg
    const profile = expiryProfile([put])
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.maxLoss).toBe(-(2 ** -34))
    expect(profile.value.breakevens).toHaveLength(1)
    expect(profile.value.breakevens[0]).toBeLessThan(50_000)
  })
})

describe('#2457 三审：零值处看相邻可表示数，不跨过邻近行权价与区间', () => {
  const d = 2 ** -36
  const chain = (strikes: number[], calls: number[]): ChainInput => ({
    years: 1,
    rate: 0,
    multiplier: 1,
    strikes: strikes.map((strike, i) => ({
      strike,
      vol: d,
      callOpenInterest: calls.includes(i) ? 1 : 0,
      putOpenInterest: calls.includes(i) ? 0 : 1,
    })),
  })

  it('外侧两档方向相反也不能盖过中点的正转负', () => {
    const c = chain([1 - 1e-9, 1 - d, 1 + d, 1 + 1e-9], [1, 3])
    expect(dealerGamma(c, 1 - Number.EPSILON / 2)!.total).toBeGreaterThan(0)
    expect(dealerGamma(c, 1 + Number.EPSILON)!.total).toBeLessThan(0)
    expect(gammaFlip(c, 1 - 1e-9, 1 + 1e-9)).toEqual({ ok: false, reason: 'no-sign-change' })
  })

  it('撞上的零两侧紧邻值同号（舍入抵消）时接着找，不漏掉穿越', () => {
    const rows = [
      [97, 0.3995009388306648, 1, 87],
      [76, 0.7799485765304177, 19, 79],
      [102, 0.4815646205477252, 61, 39],
      [124, 0.7118036392199824, 34, 2],
    ] as const
    const found = gammaFlip(
      {
        years: 30 / 365,
        rate: 0,
        multiplier: 1,
        strikes: rows.map(([strike, vol, callOpenInterest, putOpenInterest]) => ({
          strike,
          vol,
          callOpenInterest,
          putOpenInterest,
        })),
      },
      80,
      120,
    )
    expect(found.ok).toBe(true)
    if (found.ok) expect(found.value).toBeCloseTo(115.534199745978, 9)
  })

  it('两档贴得很近的负转正穿越不漏报', () => {
    const c = chain([1 - d, 1 + d], [1])
    expect(gammaFlip(c, 1 - d, 1 + d)).toEqual({ ok: true, value: 1 })
  })
})

describe('#2457 四审：下溢不定位、不报成 0，转 number 只舍入一次', () => {
  const chain: ChainInput = {
    years: 1,
    rate: 0,
    multiplier: 1,
    strikes: [
      { strike: 80, vol: 0.001, callOpenInterest: 0, putOpenInterest: 1 },
      { strike: 120, vol: 0.001, callOpenInterest: 1, putOpenInterest: 0 },
    ],
  }
  it.each([
    [78, 118],
    [80, 120],
    [82, 122],
  ])('一整段敞口下溢为零时拒报，不返回区间 [%s, %s] 的中点', (low, high) => {
    expect(gammaFlip(chain, low, high)).toEqual({ ok: false, reason: 'no-sign-change' })
  })

  it('中间拐点的盈亏小到转不成 number，不影响交出的结果；多空都是', () => {
    const a = 1e-200
    const pair = (side: 1 | -1): Leg[] => {
      const base = { side, quantity: 1, entryPrice: 0 }
      const call = { strike: a, years: 0.1, vol: 0.5, forwardRatio: 1, multiplier: 1 }
      return [
        { ...base, type: 'linear', multiplier: a },
        { ...base, ...call, type: 'option', kind: 'call' },
      ]
    }
    expect(expiryProfile(pair(1))).toEqual({
      ok: true,
      value: { breakevens: [0], maxProfit: 'unbounded', maxLoss: 0 },
    })
    expect(expiryProfile(pair(-1))).toEqual({
      ok: true,
      value: { breakevens: [0], maxProfit: 0, maxLoss: 'unbounded' },
    })
  })

  it('非零的打平点下溢为 0 是超范围', () => {
    const leg = { ...call(1e-200, 1, 1e-200, 1), forwardRatio: 1e200, multiplier: 1e200 } as Leg
    expect(expiryProfile([leg])).toEqual({ ok: false, reason: 'bad-input' })
  })

  const linear = (side: 1 | -1, entryPrice: number): Leg => ({
    type: 'linear',
    side,
    quantity: 1,
    multiplier: 1,
    entryPrice,
  })
  // 2^53 + 1 是相邻两个 double 的正中间：过一点点进位，差一点点舍去，正好则取偶。
  it.each([
    [[1e-12, 1, 2 ** 53], 2 ** 53 + 2],
    [[0.999999999999, 2 ** 53], 2 ** 53],
    [[1, 2 ** 53], 2 ** 53],
  ])('中点两侧：开仓价 %j', (entries, total) => {
    const long = expiryProfile(entries.map((entry) => linear(1, entry)))
    const short = expiryProfile(entries.map((entry) => linear(-1, entry)))
    expect(long.ok && long.value.maxLoss).toBe(-total)
    expect(short.ok && short.value.maxProfit).toBe(total)
  })

  it('随机分数转 number 与 Number(完整十进制串) 一致，含次正规数与超范围', () => {
    let seed = 7n
    const random = (below: bigint) => (seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n) % below
    for (let i = 0; i < 4000; i++) {
      let num = 1n + random(2n ** 63n)
      for (let words = random(4n); words > 0n; words--) num = num * 2n ** 63n + random(2n ** 63n)
      // 分母只含 2 和 5，十进制串是精确的。
      const [twos, fives] = [random(i % 2 ? 1100n : 80n), random(i % 4 === 3 ? 340n : 30n)]
      const places = twos > fives ? twos : fives
      const digits = num * 2n ** (places - twos) * 5n ** (places - fives)
      const expected = Number(`${i % 3 ? '' : '-'}${digits}e-${places}`)
      const got = toNumber({ num: i % 3 ? num : -num, den: 2n ** twos * 5n ** fives })
      expect(got).toBe(expected === 0 ? Number.NaN : expected)
    }
  })
})
