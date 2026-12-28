// SPDX-License-Identifier: AGPL-3.0-only
// 性质测试（#2457 审查）：包的任何公开函数都不返回 Infinity 或 NaN。算不出来是 null 或带原因的失败，无界写 'unbounded'。
import { describe, expect, it } from 'vite-plus/test'
import * as options from './index.ts'
import type { Black76Input, ChainInput, Leg } from './index.ts'

const EXTREMES = [
  0,
  -0,
  1,
  -1,
  2,
  100,
  0.5,
  1e-7,
  1e-300,
  Number.MIN_VALUE,
  1e200,
  1e300,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
  Number.NaN,
  Infinity,
  -Infinity,
]

/** 固定种子的伪随机：失败可复现。一半的参数取普通值，极端值才能走到公式深处，而不是在第一道检查就被挡掉。 */
let seed = 20260101
const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
const num = (usual: number): number => (random() < 0.6 ? usual : pick(EXTREMES))

const kind = () => pick(['call', 'put'] as const)
const black = (): Black76Input => ({
  forward: num(100),
  strike: num(100),
  years: num(1),
  rate: num(0.05),
  vol: num(0.5),
  kind: kind(),
})
const leg = (): Leg =>
  random() < 0.25
    ? { type: 'linear', side: pick([1, -1] as const), quantity: num(1), multiplier: num(1), entryPrice: num(100) }
    : {
        type: 'option',
        kind: kind(),
        strike: num(100),
        years: num(0.1),
        vol: num(0.5),
        forwardRatio: num(1),
        side: pick([1, -1] as const),
        quantity: num(1),
        multiplier: num(1),
        entryPrice: num(5),
      }
const legs = (): Leg[] => Array.from({ length: Math.floor(random() * 4) }, leg)
const chain = (): ChainInput => ({
  years: num(0.1),
  rate: num(0),
  multiplier: num(0.01),
  strikes: Array.from({ length: Math.floor(random() * 4) }, () => ({
    strike: num(100),
    vol: num(0.5),
    callOpenInterest: num(10),
    putOpenInterest: num(5),
  })),
})
const scenario = () => ({ spot: num(100), rate: num(0), volShift: num(0), yearsForward: num(0) })
const points = () => Array.from({ length: Math.floor(random() * 4) }, () => ({ delta: num(0.25), vol: num(0.5) }))

/** 每个公开函数一条随机调用；新加的公开函数不在这里，下面第一条测试会红。 */
const CALLS: Record<string, () => unknown> = {
  price: () => options.price(black()),
  greeks: () => options.greeks(black()),
  higherGreeks: () => options.higherGreeks(black()),
  impliedVol: () => options.impliedVol({ ...black(), price: num(10) }),
  toSettle: () => options.toSettle(num(100), num(100)),
  positionPnl: () => options.positionPnl(legs(), scenario()),
  positionGreeks: () => options.positionGreeks(legs(), scenario()),
  nearestExpiry: () => options.nearestExpiry(legs()),
  expiryProfile: () => options.expiryProfile(legs(), num(0)),
  scenarioGrid: () => options.scenarioGrid(legs(), scenario(), [0, num(0.1)], [0, num(0.1)]),
  deltaHedge: () => options.deltaHedge(num(0.5), num(0.01)),
  dealerGamma: () => options.dealerGamma(chain(), num(100)),
  gammaFlip: () => options.gammaFlip(chain(), num(80), num(120)),
  volAtDelta: () => options.volAtDelta(points(), num(0.25)),
  riskReversal: () => options.riskReversal(points(), points(), num(0.25)),
  butterfly: () => options.butterfly(points(), points(), num(0.5), num(0.25)),
  realizedVol: () => options.realizedVol([num(100), num(101), num(99)], num(365)),
}

/** 输出里所有不是有限数的数，带路径。 */
const broken = (value: unknown, path = ''): string[] => {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [`${path}=${value}`]
  if (typeof value !== 'object' || value === null) return value === undefined ? [`${path}=undefined`] : []
  return Object.entries(value).flatMap(([key, item]) => broken(item, `${path}.${key}`))
}

describe('公开函数不返回 Infinity / NaN', () => {
  it('扫描覆盖包的全部公开函数', () => {
    const exported = Object.entries(options).filter(([, value]) => typeof value === 'function')
    expect(exported.map(([name]) => name).sort()).toEqual(Object.keys(CALLS).sort())
  })

  it.each(Object.keys(CALLS))('%s：极端输入的结果有限或是约定的无效值', (name) => {
    for (let round = 0; round < 6000; round++) {
      const at = seed
      expect(broken(CALLS[name]!()), `种子 ${at}`).toEqual([])
    }
  })

  it('审查列的三种情形', () => {
    expect(options.deltaHedge(0.5, 0)).toBeNull()
    expect(options.toSettle(100, 0)).toBeNull()
    const zeroVol = { forward: 100, strike: 100, years: 1, rate: 0, vol: 0 }
    expect(options.greeks({ ...zeroVol, kind: 'call' })).toBeNull()
    for (const [callOpenInterest, putOpenInterest] of [
      [2, 1],
      [1, 1],
    ]) {
      const atStrike: ChainInput = {
        years: 1,
        rate: 0,
        multiplier: 1,
        strikes: [{ strike: 100, vol: 0, callOpenInterest: callOpenInterest!, putOpenInterest: putOpenInterest! }],
      }
      expect(options.dealerGamma(atStrike, 100)).toBeNull()
      expect(options.gammaFlip(atStrike, 100, 120)).toEqual({ ok: false, reason: 'bad-input' })
    }
  })
})
