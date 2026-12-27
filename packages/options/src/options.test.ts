// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  aggregateOptionPortfolioGreeks,
  attributeOptionPnl,
  buildTermStructure,
  checkSviButterflyArbitrage,
  checkSviCalendarArbitrage,
  computeScenarioGrid,
  computeSmileMetrics,
  impliedVolBlack76,
  priceBlack76,
  type OptionPortfolioLeg,
  type SviSlice,
} from './index.ts'

describe('@katanaview/options Black-76, Greeks, SVI, and Scenario Engine', () => {
  it('matches #2566 golden BTC-USD 30d ATM Call price (5713.77) and Delta (0.528569)', () => {
    const res = priceBlack76({
      forward: 100_000,
      strike: 100_000,
      timeToExpiryYears: 30 / 365,
      riskFreeRate: 0,
      volatility: 0.5,
      right: 'call',
    })
    expect(Number(res.priceUsd.toFixed(2))).toBe(5713.77)
    expect(Number(res.delta.toFixed(6))).toBe(0.528569)
    expect(res.priceCoin).toBeCloseTo(res.priceUsd / 100_000, 10)
  })

  it('matches finite-difference first- and second-order Greeks (delta..charm) within 1e-6 relative error', () => {
    const base = {
      forward: 100_000,
      strike: 105_000,
      timeToExpiryYears: 45 / 365,
      riskFreeRate: 0.05,
      volatility: 0.55,
      right: 'call' as const,
    }
    const g = priceBlack76(base)
    const epsF = 1e-2
    const epsS = 1e-6
    const epsT = 1e-6
    const epsR = 1e-6

    const fdDelta =
      (priceBlack76({ ...base, forward: base.forward + epsF }).priceUsd -
        priceBlack76({ ...base, forward: base.forward - epsF }).priceUsd) /
      (2 * epsF)
    const fdGamma =
      (priceBlack76({ ...base, forward: base.forward + epsF }).delta -
        priceBlack76({ ...base, forward: base.forward - epsF }).delta) /
      (2 * epsF)
    const fdVega =
      (priceBlack76({ ...base, volatility: base.volatility + epsS }).priceUsd -
        priceBlack76({ ...base, volatility: base.volatility - epsS }).priceUsd) /
      (2 * epsS)
    const fdTheta =
      (priceBlack76({ ...base, timeToExpiryYears: base.timeToExpiryYears - epsT }).priceUsd -
        priceBlack76({ ...base, timeToExpiryYears: base.timeToExpiryYears + epsT }).priceUsd) /
      (2 * epsT)
    const fdRho =
      (priceBlack76({ ...base, riskFreeRate: base.riskFreeRate + epsR }).priceUsd -
        priceBlack76({ ...base, riskFreeRate: base.riskFreeRate - epsR }).priceUsd) /
      (2 * epsR)
    const fdVanna =
      (priceBlack76({ ...base, volatility: base.volatility + epsS }).delta -
        priceBlack76({ ...base, volatility: base.volatility - epsS }).delta) /
      (2 * epsS)
    const fdVolga =
      (priceBlack76({ ...base, volatility: base.volatility + epsS }).vega -
        priceBlack76({ ...base, volatility: base.volatility - epsS }).vega) /
      (2 * epsS)
    const fdCharm =
      (priceBlack76({ ...base, timeToExpiryYears: base.timeToExpiryYears - epsT }).delta -
        priceBlack76({ ...base, timeToExpiryYears: base.timeToExpiryYears + epsT }).delta) /
      (2 * epsT)

    for (const [ana, fd] of [
      [g.delta, fdDelta],
      [g.gamma, fdGamma],
      [g.vega, fdVega],
      [g.theta, fdTheta],
      [g.rho, fdRho],
      [g.vanna, fdVanna],
      [g.volga, fdVolga],
      [g.charm, fdCharm],
    ] as const) {
      expect(Math.abs(ana - fd) / Math.max(Math.abs(fd), 1e-12)).toBeLessThan(1e-6)
    }
  })

  it('inverts Black-76 implied volatility accurately and rejects below-intrinsic prices', () => {
    const priced = priceBlack76({
      forward: 100_000,
      strike: 95_000,
      timeToExpiryYears: 60 / 365,
      riskFreeRate: 0.02,
      volatility: 0.62,
      right: 'put',
    })
    const solved = impliedVolBlack76({
      forward: 100_000,
      strike: 95_000,
      timeToExpiryYears: 60 / 365,
      riskFreeRate: 0.02,
      marketPriceUsd: priced.priceUsd,
      right: 'put',
    })
    expect(solved.ok).toBe(true)
    expect(solved.volatility).not.toBeNull()
    expect(Math.abs((solved.volatility ?? 0) - 0.62)).toBeLessThan(1e-7)

    const bad = impliedVolBlack76({
      forward: 100_000,
      strike: 90_000,
      timeToExpiryYears: 30 / 365,
      riskFreeRate: 0,
      marketPriceUsd: 5_000,
      right: 'call',
    })
    expect(bad.ok).toBe(false)
    expect(bad.reason).toBe('below_intrinsic')
  })

  it('validates SVI static no-arbitrage (butterfly + calendar), 25-delta RR/BF, and term structure', () => {
    const nearSlice: SviSlice = {
      expiryLabel: '30D',
      timeToExpiryYears: 30 / 365,
      forward: 100_000,
      riskFreeRate: 0,
      params: { a: 0.015, b: 0.08, rho: -0.25, m: 0, sigma: 0.15 },
    }
    const farSlice: SviSlice = {
      expiryLabel: '90D',
      timeToExpiryYears: 90 / 365,
      forward: 100_000,
      riskFreeRate: 0,
      params: { a: 0.045, b: 0.12, rho: -0.2, m: 0, sigma: 0.2 },
    }
    expect(checkSviButterflyArbitrage(nearSlice.params).arbitrageFree).toBe(true)
    expect(checkSviCalendarArbitrage([nearSlice, farSlice]).arbitrageFree).toBe(true)

    const badButterfly = checkSviButterflyArbitrage({ a: 0.002, b: 0.85, rho: -0.95, m: 0, sigma: 0.02 })
    expect(badButterfly.arbitrageFree).toBe(false)

    const invertedFar: SviSlice = { ...farSlice, params: { ...farSlice.params, a: 0.005, b: 0.01 } }
    expect(checkSviCalendarArbitrage([nearSlice, invertedFar]).arbitrageFree).toBe(false)

    const skew = computeSmileMetrics(nearSlice)
    expect(skew.riskReversal25d).toBeLessThan(0)
    expect(skew.butterfly25d).toBeGreaterThan(0)
    const term = buildTermStructure([farSlice, nearSlice])
    expect(term[0]?.expiryLabel).toBe('30D')
    expect(term[1]?.expiryLabel).toBe('90D')
  })

  it('computes portfolio Greeks, perp delta hedge, 2D full-reval scenario grid, and P&L attribution', () => {
    const legs: OptionPortfolioLeg[] = [
      {
        legId: 'call-leg',
        underlying: 'BTC-USD',
        kind: 'option',
        signedQuantity: 2,
        contractMultiplier: 1,
        entryPriceUsd: 5713.77,
        forward: 100_000,
        expiryLabel: '30D',
        strike: 100_000,
        timeToExpiryYears: 30 / 365,
        riskFreeRate: 0,
        volatility: 0.5,
        right: 'call',
      },
      {
        legId: 'perp-hedge',
        underlying: 'BTC-USD',
        kind: 'perp',
        signedQuantity: -1,
        contractMultiplier: 1,
        entryPriceUsd: 100_000,
        forward: 100_000,
      },
    ]
    const summary = aggregateOptionPortfolioGreeks('BTC-USD', legs)
    expect(summary.netDelta).toBeCloseTo(2 * 0.528569 - 1, 5)
    expect(summary.perpHedgeQuantityToNeutralizeDelta).toBeCloseTo(-summary.netDelta, 8)

    const grid = computeScenarioGrid('BTC-USD', legs, [-0.2, 0, 0.2], [-0.1, 0, 0.1], 1)
    expect(grid.cells).toHaveLength(9)
    expect(grid.worstCasePnlUsd).toBeLessThan(grid.bestCasePnlUsd)

    const attr = attributeOptionPnl({
      legs,
      nextForward: 103_000,
      nextVolShiftAbs: 0.03,
      elapsedDays: 1,
    })
    expect(Math.abs(attr.residualPnlUsd)).toBeLessThan(Math.abs(attr.actualPnlUsd) * 0.05 + 5)
  })
})
