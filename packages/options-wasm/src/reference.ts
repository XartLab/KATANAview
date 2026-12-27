// SPDX-License-Identifier: AGPL-3.0-only
// Pure-TS zero-Node/DOM reference fallback matching the Rust @katanaview/options-wasm binary layout.

import {
  FIXED_SCALE,
  GREEKS_PROFILE_STRIDE,
  SCENARIO_CELL_STRIDE,
  SVI_CELL_STRIDE,
  type OptionsQuantEngine,
  type QuantBlack76Output,
} from './types.ts'

const INV_SQRT_2PI = 0.3989422804014327
const FRAC_1_SQRT_2 = 0.7071067811865476

function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax)
  return sign * y
}

function normCdf(x: number): number {
  return 0.5 * (1 + erfApprox(x * FRAC_1_SQRT_2))
}

function normPdf(x: number): number {
  return INV_SQRT_2PI * Math.exp(-0.5 * x * x)
}

export function divRoundHalfEvenBigInt(num: bigint, den: bigint): bigint {
  const q = num / den
  const r = num % den
  const absR2 = (r < 0n ? -r : r) * 2n
  if (absR2 > den || (absR2 === den && q % 2n !== 0n)) {
    return num >= 0n ? q + 1n : q - 1n
  }
  return q
}

function refPriceBlack76(
  f: number,
  k: number,
  t: number,
  r: number,
  sig: number,
  isCall: boolean,
): QuantBlack76Output {
  const df = Math.exp(-r * Math.max(t, 0))
  const intr = df * (isCall ? Math.max(f - k, 0) : Math.max(k - f, 0))
  if (t <= 0 || sig <= 0 || f <= 0 || k <= 0) {
    return {
      priceUsd: intr,
      priceCoin: f > 0 ? intr / f : 0,
      intrinsicUsd: intr,
      timeValueUsd: 0,
      d1: 0,
      d2: 0,
      delta: isCall ? (f > k ? df : 0) : f < k ? -df : 0,
      gamma: 0,
      vega: 0,
      theta: 0,
      rho: 0,
      vanna: 0,
      volga: 0,
      charm: 0,
    }
  }
  const sqT = Math.sqrt(t)
  const vSqT = sig * sqT
  const d1 = (Math.log(f / k) + 0.5 * sig * sig * t) / vSqT
  const d2 = d1 - vSqT
  const nd1 = normCdf(d1)
  const nd2 = normCdf(d2)
  const pdf1 = normPdf(d1)
  const priceUsd = isCall ? df * (f * nd1 - k * nd2) : df * (k * normCdf(-d2) - f * normCdf(-d1))
  const delta = isCall ? df * nd1 : df * (nd1 - 1)
  const gamma = (df * pdf1) / (f * vSqT)
  const vega = df * f * pdf1 * sqT
  const theta = -(df * f * pdf1 * sig) / (2 * sqT) + r * priceUsd
  const rho = -t * priceUsd
  const vanna = -(df * pdf1 * d2) / sig
  const volga = (vega * d1 * d2) / sig
  const charmCore = df * pdf1 * (-d2 / (2 * t))
  const charm = isCall ? r * df * nd1 - charmCore : r * df * (nd1 - 1) - charmCore
  return {
    priceUsd,
    priceCoin: priceUsd / f,
    intrinsicUsd: intr,
    timeValueUsd: Math.max(priceUsd - intr, 0),
    d1,
    d2,
    delta,
    gamma,
    vega,
    theta,
    rho,
    vanna,
    volga,
    charm,
  }
}

export function createReferenceOptionsQuantEngine(): OptionsQuantEngine {
  return {
    backend: 'reference-ts',
    priceBlack76: refPriceBlack76,
    fillSviSurfaceGrid(slices, kMin, kMax, kSteps): Float32Array {
      const cols = Math.max(kSteps, 2)
      const out = new Float32Array(slices.length * cols * SVI_CELL_STRIDE)
      let written = 0
      for (let s = 0; s < slices.length; s++) {
        const sl = slices[s]!
        for (let c = 0; c < cols; c++) {
          const k = kMin + ((kMax - kMin) * c) / (cols - 1)
          const dk = k - sl.m
          const root = Math.sqrt(dk * dk + sl.sigma * sl.sigma)
          const w = sl.a + sl.b * (sl.rho * dk + root)
          const iv = w > 0 && sl.timeToExpiryYears > 0 ? Math.sqrt(w / sl.timeToExpiryYears) : 0
          const wp = sl.b * (sl.rho + dk / root)
          const wpp = (sl.b * sl.sigma * sl.sigma) / (root * root * root)
          const g = w <= 1e-12 ? -1 : (1 - (k * wp) / (2 * w)) ** 2 - 0.25 * wp * wp * (1 / w + 0.25) + 0.5 * wpp
          let cArb = 0
          if (s > 0) {
            const prev = slices[s - 1]!
            const pdk = k - prev.m
            const pw = prev.a + prev.b * (prev.rho * pdk + Math.sqrt(pdk * pdk + prev.sigma * prev.sigma))
            if (w + 1e-9 < pw) cArb = 1
          }
          const b = written * SVI_CELL_STRIDE
          out[b] = k
          out[b + 1] = sl.timeToExpiryYears
          out[b + 2] = iv
          out[b + 3] = g
          out[b + 4] = g < -1e-9 ? 1 : 0
          out[b + 5] = cArb
          written++
        }
      }
      return out
    },
    fillScenarioGrid(legs, spotShifts, volShifts, horizonDays): Float32Array {
      const out = new Float32Array(spotShifts.length * volShifts.length * SCENARIO_CELL_STRIDE)
      const dtY = Math.max(horizonDays / 365, 0)
      let baseVal = 0
      const baseLegs = legs.map((leg) => {
        const scale = leg.signedQty * leg.multiplier
        if (!leg.isOption) {
          baseVal += scale * leg.forward
          return null
        }
        const g = refPriceBlack76(leg.forward, leg.strike, leg.timeToExpiryYears, leg.riskFreeRate, leg.volatility, leg.isCall)
        baseVal += scale * g.priceUsd
        return g
      })
      let idx = 0
      for (const ds of spotShifts) {
        for (const dv of volShifts) {
          let sVal = 0
          let sDelta = 0
          let sGamma = 0
          let taylor = 0
          for (let i = 0; i < legs.length; i++) {
            const leg = legs[i]!
            const scale = leg.signedQty * leg.multiplier
            const df = leg.forward * ds
            const fNew = Math.max(leg.forward + df, 1e-6)
            if (!leg.isOption) {
              sVal += scale * fNew
              sDelta += scale
              taylor += scale * df
              continue
            }
            const bl = baseLegs[i]!
            const sg = refPriceBlack76(
              fNew,
              leg.strike,
              Math.max(leg.timeToExpiryYears - dtY, 0),
              leg.riskFreeRate,
              Math.max(leg.volatility + dv, 1e-4),
              leg.isCall,
            )
            sVal += scale * sg.priceUsd
            sDelta += scale * sg.delta
            sGamma += scale * sg.gamma
            taylor += scale * (bl.delta * df + 0.5 * bl.gamma * df * df + bl.vega * dv + (bl.theta / 365) * horizonDays)
          }
          const full = sVal - baseVal
          const b = idx * SCENARIO_CELL_STRIDE
          out[b] = ds
          out[b + 1] = dv
          out[b + 2] = full
          out[b + 3] = taylor
          out[b + 4] = full - taylor
          out[b + 5] = sDelta
          out[b + 6] = sGamma
          idx++
        }
      }
      return out
    },
    fillGreeksProfile(strike, tYears, r, sigma, isCall, perpHedgeQty, spotPoints): Float32Array {
      const out = new Float32Array(spotPoints.length * GREEKS_PROFILE_STRIDE)
      for (let i = 0; i < spotPoints.length; i++) {
        const spot = spotPoints[i]!
        const g = refPriceBlack76(spot, strike, tYears, r, sigma, isCall)
        const b = i * GREEKS_PROFILE_STRIDE
        out[b] = spot
        out[b + 1] = g.priceUsd
        out[b + 2] = g.delta
        out[b + 3] = g.gamma
        out[b + 4] = g.vega
        out[b + 5] = g.theta / 365
        out[b + 6] = g.vanna
        out[b + 7] = g.volga
        out[b + 8] = g.charm / 365
        out[b + 9] = g.delta + perpHedgeQty
      }
      return out
    },
    evalSpreadToFixScaled(fixScaled, spreadBpsScaled): bigint {
      const den = 10_000n * FIXED_SCALE
      return divRoundHalfEvenBigInt(fixScaled * (den + spreadBpsScaled), den)
    },
    evalLoanAct365Scaled(principalScaled, annualRateBps, days): bigint {
      return divRoundHalfEvenBigInt(principalScaled * annualRateBps * days, 10_000n * 365n)
    },
  }
}
