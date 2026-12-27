// SPDX-License-Identifier: AGPL-3.0-only
// SVI volatility smile parameterization, static no-arbitrage checks (butterfly + calendar),
// 25-delta Risk Reversal / Butterfly, and ATM term structure (#2442, #2449).

import { priceBlack76 } from './black76.ts'

export interface SviParams {
  readonly a: number
  readonly b: number
  readonly rho: number
  readonly m: number
  readonly sigma: number
}

export interface SviSlice {
  readonly expiryLabel: string
  readonly timeToExpiryYears: number
  readonly forward: number
  readonly riskFreeRate: number
  readonly params: SviParams
}

export interface ButterflyArbitrageCheck {
  readonly arbitrageFree: boolean
  readonly minDensity: number
  readonly worstLogMoneyness: number
  readonly violations: readonly { readonly logMoneyness: number; readonly density: number }[]
}

export interface CalendarArbitrageCheck {
  readonly arbitrageFree: boolean
  readonly violations: readonly {
    readonly nearExpiry: string
    readonly farExpiry: string
    readonly logMoneyness: number
    readonly nearTotalVariance: number
    readonly farTotalVariance: number
  }[]
}

export interface SmileSkewMetrics {
  readonly expiryLabel: string
  readonly timeToExpiryYears: number
  readonly atmIv: number
  readonly call25dStrike: number
  readonly call25dIv: number
  readonly put25dStrike: number
  readonly put25dIv: number
  readonly riskReversal25d: number
  readonly butterfly25d: number
}

export interface TermStructurePoint {
  readonly expiryLabel: string
  readonly timeToExpiryYears: number
  readonly atmIv: number
  readonly totalVariance: number
}

/** Raw SVI total implied variance w(k) = a + b * (rho * (k - m) + sqrt((k - m)^2 + sigma^2)). */
export function totalVarianceSvi(logMoneyness: number, params: SviParams): number {
  const dx = logMoneyness - params.m
  return params.a + params.b * (params.rho * dx + Math.sqrt(dx * dx + params.sigma * params.sigma))
}

export function sviImpliedVol(logMoneyness: number, timeToExpiryYears: number, params: SviParams): number {
  if (!(timeToExpiryYears > 0)) {
    throw new RangeError('timeToExpiryYears must be > 0')
  }
  const w = totalVarianceSvi(logMoneyness, params)
  if (!(w > 0)) {
    throw new RangeError('SVI total variance must be > 0')
  }
  return Math.sqrt(w / timeToExpiryYears)
}

/**
 * Durrleman (2004) / Gatheral-Jacquier (2014) local butterfly density function g(k):
 *   g(k) = (1 - k * w'(k) / (2 * w(k)))^2 - (w'(k)^2 / 4) * (1 / w(k) + 1 / 4) + w''(k) / 2
 * Static butterfly no-arbitrage requires g(k) >= 0 across the strike grid.
 */
export function durrlemanDensity(logMoneyness: number, params: SviParams): number {
  const dx = logMoneyness - params.m
  const rad = Math.sqrt(dx * dx + params.sigma * params.sigma)
  const w = params.a + params.b * (params.rho * dx + rad)
  if (!(w > 0)) return -1
  const wp = params.b * (params.rho + dx / rad)
  const wpp = (params.b * params.sigma * params.sigma) / (rad * rad * rad)
  const term1 = 1 - (logMoneyness * wp) / (2 * w)
  return term1 * term1 - (wp * wp * (1 / w + 0.25)) / 4 + 0.5 * wpp
}

export function checkSviButterflyArbitrage(
  params: SviParams,
  kMin = -1.2,
  kMax = 1.2,
  steps = 96,
): ButterflyArbitrageCheck {
  const violations: { readonly logMoneyness: number; readonly density: number }[] = []
  let minDensity = Number.POSITIVE_INFINITY
  let worstK = 0

  for (let i = 0; i <= steps; i++) {
    const k = kMin + ((kMax - kMin) * i) / steps
    const g = durrlemanDensity(k, params)
    if (g < minDensity) {
      minDensity = g
      worstK = k
    }
    if (g < -1e-10) {
      violations.push({ logMoneyness: k, density: g })
    }
  }

  return {
    arbitrageFree: violations.length === 0,
    minDensity,
    worstLogMoneyness: worstK,
    violations,
  }
}

export function checkSviCalendarArbitrage(
  slices: readonly SviSlice[],
  kMin = -1.0,
  kMax = 1.0,
  steps = 80,
): CalendarArbitrageCheck {
  const sorted = [...slices].sort((x, y) => x.timeToExpiryYears - y.timeToExpiryYears)
  const violations: {
    readonly nearExpiry: string
    readonly farExpiry: string
    readonly logMoneyness: number
    readonly nearTotalVariance: number
    readonly farTotalVariance: number
  }[] = []

  for (let s = 0; s < sorted.length - 1; s++) {
    const near = sorted[s]
    const far = sorted[s + 1]
    if (!near || !far) continue
    for (let i = 0; i <= steps; i++) {
      const k = kMin + ((kMax - kMin) * i) / steps
      const wNear = totalVarianceSvi(k, near.params)
      const wFar = totalVarianceSvi(k, far.params)
      if (wFar + 1e-10 < wNear) {
        violations.push({
          nearExpiry: near.expiryLabel,
          farExpiry: far.expiryLabel,
          logMoneyness: k,
          nearTotalVariance: wNear,
          farTotalVariance: wFar,
        })
      }
    }
  }

  return {
    arbitrageFree: violations.length === 0,
    violations,
  }
}

function solveStrikeForDelta(
  slice: SviSlice,
  right: 'call' | 'put',
  targetSignedDelta: number,
): { readonly strike: number; readonly iv: number } {
  let loK = slice.forward * 0.25
  let hiK = slice.forward * 2.5
  for (let i = 0; i < 64; i++) {
    const midK = 0.5 * (loK + hiK)
    const k = Math.log(midK / slice.forward)
    const iv = sviImpliedVol(k, slice.timeToExpiryYears, slice.params)
    const priced = priceBlack76({
      forward: slice.forward,
      strike: midK,
      timeToExpiryYears: slice.timeToExpiryYears,
      riskFreeRate: slice.riskFreeRate,
      volatility: iv,
      right,
    })
    // Call delta decreases monotonically with K (from +df to 0); Put delta increases toward 0 (from -df to 0)
    if (right === 'call') {
      if (priced.delta > targetSignedDelta) loK = midK
      else hiK = midK
    } else {
      if (priced.delta < targetSignedDelta) hiK = midK
      else loK = midK
    }
  }
  const strike = 0.5 * (loK + hiK)
  const iv = sviImpliedVol(Math.log(strike / slice.forward), slice.timeToExpiryYears, slice.params)
  return { strike, iv }
}

export function computeSmileMetrics(slice: SviSlice): SmileSkewMetrics {
  const atmIv = sviImpliedVol(0, slice.timeToExpiryYears, slice.params)
  const call25 = solveStrikeForDelta(slice, 'call', 0.25)
  const put25 = solveStrikeForDelta(slice, 'put', -0.25)
  const riskReversal25d = call25.iv - put25.iv
  const butterfly25d = 0.5 * (call25.iv + put25.iv) - atmIv

  return {
    expiryLabel: slice.expiryLabel,
    timeToExpiryYears: slice.timeToExpiryYears,
    atmIv,
    call25dStrike: call25.strike,
    call25dIv: call25.iv,
    put25dStrike: put25.strike,
    put25dIv: put25.iv,
    riskReversal25d,
    butterfly25d,
  }
}

export function buildTermStructure(slices: readonly SviSlice[]): readonly TermStructurePoint[] {
  return [...slices]
    .sort((x, y) => x.timeToExpiryYears - y.timeToExpiryYears)
    .map((slice) => {
      const totalVariance = totalVarianceSvi(0, slice.params)
      return {
        expiryLabel: slice.expiryLabel,
        timeToExpiryYears: slice.timeToExpiryYears,
        atmIv: Math.sqrt(totalVariance / slice.timeToExpiryYears),
        totalVariance,
      }
    })
}
