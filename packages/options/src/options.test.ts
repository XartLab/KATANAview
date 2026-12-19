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
  normCdf,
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
    expect(Math.abs(price(input(row)) - row.price)).toBeLessThan(1e-6)
    const g = greeks(input(row))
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
    expect(price({ ...base, kind: 'call' }) - price({ ...base, kind: 'put' })).toBeCloseTo(-10000, 6)
    const discounted = { forward: 3000, strike: 2500, years: 90 * DAY, rate: 0.05, vol: 0.7 }
    expect(price({ ...discounted, kind: 'call' }) - price({ ...discounted, kind: 'put' })).toBeCloseTo(
      Math.exp(-0.05 * 90 * DAY) * 500,
      8,
    )
  })

  it('换成结算币种：除以远期价', () => {
    expect(toSettle(price(input(GOLDEN[0])), 100000)).toBeCloseTo(0.05713768, 8)
  })

  it('二阶希腊值', () => {
    const expected = [
      { vanna: 0.0570399, volga: -117.2053, charm: -0.00047533 },
      { vanna: 0.38143773, volga: 5118.6183, charm: -0.00381438 },
      { vanna: -0.26915633, volga: 3751.2823, charm: 0.01538036 },
    ]
    expected.forEach((want, index) => {
      const got = higherGreeks(input(GOLDEN[index]))
      expect(Math.abs(got.vanna - want.vanna)).toBeLessThan(1e-8)
      expect(Math.abs(got.volga - want.volga)).toBeLessThan(1e-4)
      expect(Math.abs(got.charm - want.charm)).toBeLessThan(1e-8)
    })
  })

  it('Charm 带利率时与差分一致（看跌，r = 5%）', () => {
    const row = input(GOLDEN[3])
    const step = DAY / 1000
    const numeric =
      ((greeks({ ...row, years: row.years - step }).delta - greeks({ ...row, years: row.years + step }).delta) / 2) *
      1000
    expect(Math.abs(higherGreeks(row).charm - numeric)).toBeLessThan(1e-9)
  })

  it('已到期：价格是内在价值，希腊值除 Delta 外为 0', () => {
    const expired = { forward: 105000, strike: 100000, years: 0, rate: 0, vol: 0.5 }
    expect(price({ ...expired, kind: 'call' })).toBe(5000)
    expect(price({ ...expired, kind: 'put' })).toBe(0)
    expect(greeks({ ...expired, kind: 'call' })).toEqual({ delta: 1, gamma: 0, vega: 0, theta: 0, rho: 0 })
    expect(greeks({ ...expired, kind: 'put' }).delta).toBe(0)
    expect(higherGreeks({ ...expired, kind: 'call' })).toEqual({ vanna: 0, volga: 0, charm: 0 })
  })

  it('不合法的输入给 NaN，不给 0', () => {
    expect(price({ forward: 0, strike: 100, years: 1, rate: 0, vol: 0.5, kind: 'call' })).toBeNaN()
    expect(price({ forward: 100, strike: Number.NaN, years: 1, rate: 0, vol: 0.5, kind: 'call' })).toBeNaN()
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
    expect(Math.abs(positionPnl(straddle(), now))).toBeLessThan(1e-6)
    const total = positionGreeks(straddle(), now)
    expect(Math.abs(total.delta - 0.05713768)).toBeLessThan(1e-8)
    expect(Math.abs(total.vega - 2 * 11407.980721)).toBeLessThan(1e-5)
  })

  it('把一条腿的方向写反，合计 Delta 就不对', () => {
    const legs = straddle()
    const flipped: Leg[] = [legs[0], { ...legs[1], side: -1 }]
    expect(Math.abs(positionGreeks(flipped, now).delta - 1)).toBeLessThan(1e-8)
  })

  it('到期盈亏：两个盈亏平衡点、最大亏损、盈利无界', () => {
    const profile = expiryProfile(straddle())
    expect(profile.ok).toBe(true)
    if (!profile.ok) return
    expect(profile.value.breakevens).toHaveLength(2)
    expect(profile.value.breakevens[0]).toBeCloseTo(88572.464982, 5)
    expect(profile.value.breakevens[1]).toBeCloseTo(111427.535018, 5)
    expect(profile.value.maxLoss).toBeCloseTo(-11427.535018, 5)
    expect(profile.value.maxProfit).toBe(Number.POSITIVE_INFINITY)
  })

  it('情景网格：不动那一格是 0，现价 +10% 那一格是 3123.332545', () => {
    const grid = scenarioGrid(straddle(), now, [-0.1, 0, 0.1], [-0.1, 0, 0.1])
    expect(grid).toHaveLength(3)
    expect(grid[0]).toHaveLength(3)
    expect(Math.abs(grid[1][1].pnl)).toBeLessThan(1e-6)
    expect(Math.abs(grid[2][1].pnl - 3123.332545)).toBeLessThan(1e-5)
    // 买入跨式是多 Vega：波动率加 10 点比减 10 点赚得多。
    expect(grid[1][2].pnl).toBeGreaterThan(0)
    expect(grid[1][0].pnl).toBeLessThan(0)
    expect(Math.abs(grid[1][1].delta - 0.05713768)).toBeLessThan(1e-8)
  })

  it('情景把波动率平移到非正：按 MIN_VOL 算，与明确取 MIN_VOL 的那一格相等', () => {
    // 契约（types.ts 的 Scenario.volShift 与 PR 的「兜底」）：平移后非正的波动率按 MIN_VOL 估值，
    // 即 σ→0 的极限——折现内在价值附近，不当作算不出来（#2457 审查）。
    // 撤掉 optionInput 里的下限这条测试就红：−0.7 那格会按内在价值算，与 MIN_VOL 那格差出权利金的量级。
    const far = scenarioGrid(straddle(), now, [0], [-0.7])[0][0]
    const floor = scenarioGrid(straddle(), now, [0], [MIN_VOL - 0.5])[0][0]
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
    expect(profile.value.maxLoss).toBe(Number.NEGATIVE_INFINITY)
    expect(profile.value.maxProfit).toBeCloseTo(2 * 0.01 * 3270.260505, 8)
    expect(profile.value.breakevens).toHaveLength(1)
    expect(profile.value.breakevens[0]).toBeCloseTo(113270.260505, 5)
  })

  it('牛市看涨价差：盈亏都有界，一个盈亏平衡点', () => {
    const legs: Leg[] = [
      {
        type: 'option',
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
    expect(profile.value.maxProfit).toBe(Number.POSITIVE_INFINITY)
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
    expect(profile.value.maxProfit).toBe(Number.POSITIVE_INFINITY)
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
    const hedge = deltaHedge(0.05713768, 0.01)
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
      return { vol, delta: greeks({ forward: 100000, strike, years: 30 * DAY, rate: 0, vol, kind }).delta }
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
    const { byStrike, total } = dealerGamma(chain, 100000)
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
