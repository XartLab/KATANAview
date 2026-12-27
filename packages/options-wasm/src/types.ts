// SPDX-License-Identifier: AGPL-3.0-only
// Shared binary buffer strides and contracts for @katanaview/options-wasm.

export const SVI_CELL_STRIDE = 6
export const SCENARIO_CELL_STRIDE = 7
export const GREEKS_PROFILE_STRIDE = 10
export const FIXED_SCALE = 100_000_000n

export interface QuantSviSliceInput {
  readonly timeToExpiryYears: number
  readonly forward: number
  readonly riskFreeRate: number
  readonly a: number
  readonly b: number
  readonly rho: number
  readonly m: number
  readonly sigma: number
}

export interface QuantOptionLegInput {
  readonly isOption: boolean
  readonly signedQty: number
  readonly multiplier: number
  readonly forward: number
  readonly strike: number
  readonly timeToExpiryYears: number
  readonly riskFreeRate: number
  readonly volatility: number
  readonly isCall: boolean
}

export interface QuantBlack76Output {
  readonly priceUsd: number
  readonly priceCoin: number
  readonly intrinsicUsd: number
  readonly timeValueUsd: number
  readonly d1: number
  readonly d2: number
  readonly delta: number
  readonly gamma: number
  readonly vega: number
  readonly theta: number
  readonly rho: number
  readonly vanna: number
  readonly volga: number
  readonly charm: number
}

export interface OptionsQuantEngine {
  readonly backend: 'wasm' | 'reference-ts'
  priceBlack76(
    forward: number,
    strike: number,
    timeToExpiryYears: number,
    riskFreeRate: number,
    volatility: number,
    isCall: boolean,
  ): QuantBlack76Output
  fillSviSurfaceGrid(
    slices: readonly QuantSviSliceInput[],
    kMin: number,
    kMax: number,
    kSteps: number,
  ): Float32Array
  fillScenarioGrid(
    legs: readonly QuantOptionLegInput[],
    spotShifts: readonly number[],
    volShifts: readonly number[],
    horizonDays: number,
  ): Float32Array
  fillGreeksProfile(
    strike: number,
    timeToExpiryYears: number,
    riskFreeRate: number,
    volatility: number,
    isCall: boolean,
    perpHedgeQty: number,
    spotPoints: readonly number[],
  ): Float32Array
  evalSpreadToFixScaled(fixScaled: bigint, spreadBpsScaled: bigint): bigint
  evalLoanAct365Scaled(principalScaled: bigint, annualRateBps: bigint, days: bigint): bigint
}
