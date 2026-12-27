// SPDX-License-Identifier: AGPL-3.0-only
// Public entry point & zero-JSON linear-memory WASM loader for @katanaview/options-wasm.

import {
  GREEKS_PROFILE_STRIDE,
  SCENARIO_CELL_STRIDE,
  SVI_CELL_STRIDE,
  type OptionsQuantEngine,
  type QuantBlack76Output,
} from './types.ts'

export { createReferenceOptionsQuantEngine, divRoundHalfEvenBigInt } from './reference.ts'
export {
  FIXED_SCALE,
  GREEKS_PROFILE_STRIDE,
  SCENARIO_CELL_STRIDE,
  SVI_CELL_STRIDE,
  type OptionsQuantEngine,
  type QuantBlack76Output,
  type QuantOptionLegInput,
  type QuantSviSliceInput,
} from './types.ts'

interface OptionsWasmExports {
  readonly memory: WebAssembly.Memory
  oq_alloc_f64(count: number): number
  oq_free_f64(ptr: number, count: number): void
  oq_alloc_f32(count: number): number
  oq_free_f32(ptr: number, count: number): void
  oq_price_black76(
    forward: number,
    strike: number,
    tYears: number,
    r: number,
    sigma: number,
    isCall: number,
    outPtr: number,
  ): number
  oq_implied_vol(
    forward: number,
    strike: number,
    tYears: number,
    r: number,
    marketPriceUsd: number,
    isCall: number,
  ): number
  oq_fill_svi_grid_f32(
    slicesPtr: number,
    sliceCount: number,
    kMin: number,
    kMax: number,
    kSteps: number,
    outPtr: number,
    outCap: number,
  ): number
  oq_fill_scenario_grid_f32(
    legsPtr: number,
    legCount: number,
    spotPtr: number,
    spotCount: number,
    volPtr: number,
    volCount: number,
    horizonDays: number,
    outPtr: number,
    outCap: number,
  ): number
  oq_fill_greeks_profile_f32(
    strike: number,
    tYears: number,
    r: number,
    sigma: number,
    isCall: number,
    perpHedgeQty: number,
    spotPtr: number,
    spotCount: number,
    outPtr: number,
    outCap: number,
  ): number
  oq_eval_spread_to_fix_i64(fixScaled: bigint, spreadBpsScaled: bigint): bigint
  oq_eval_loan_act365_i64(
    principalScaled: bigint,
    annualRateBps: bigint,
    days: bigint,
    collateralScaled: bigint,
  ): bigint
}

function resolveWasmExports(raw: WebAssembly.Exports): OptionsWasmExports {
  if (!(raw.memory instanceof WebAssembly.Memory)) {
    throw new Error('options.wasm missing exported WebAssembly.Memory')
  }
  return raw as OptionsWasmExports
}

export async function loadOptionsWasm(wasm: BufferSource): Promise<OptionsQuantEngine> {
  const { instance } = await WebAssembly.instantiate(wasm, {})
  const api = resolveWasmExports(instance.exports)
  return {
    backend: 'wasm',
    priceBlack76(f, k, t, r, sig, isCall): QuantBlack76Output {
      const ptr = api.oq_alloc_f64(14)
      try {
        api.oq_price_black76(f, k, t, r, sig, isCall ? 1 : 0, ptr)
        const v = new Float64Array(api.memory.buffer, ptr, 14)
        return {
          priceUsd: v[0]!,
          priceCoin: v[1]!,
          intrinsicUsd: v[2]!,
          timeValueUsd: v[3]!,
          d1: v[4]!,
          d2: v[5]!,
          delta: v[6]!,
          gamma: v[7]!,
          vega: v[8]!,
          theta: v[9]!,
          rho: v[10]!,
          vanna: v[11]!,
          volga: v[12]!,
          charm: v[13]!,
        }
      } finally {
        api.oq_free_f64(ptr, 14)
      }
    },
    fillSviSurfaceGrid(slices, kMin, kMax, kSteps): Float32Array {
      const cols = Math.max(kSteps, 2)
      const cap = slices.length * cols * SVI_CELL_STRIDE
      const inPtr = api.oq_alloc_f64(slices.length * 8)
      const outPtr = api.oq_alloc_f32(cap)
      try {
        const inp = new Float64Array(api.memory.buffer, inPtr, slices.length * 8)
        for (let i = 0; i < slices.length; i++) {
          const s = slices[i]!
          const o = i * 8
          inp[o] = s.timeToExpiryYears
          inp[o + 1] = s.forward
          inp[o + 2] = s.riskFreeRate
          inp[o + 3] = s.a
          inp[o + 4] = s.b
          inp[o + 5] = s.rho
          inp[o + 6] = s.m
          inp[o + 7] = s.sigma
        }
        api.oq_fill_svi_grid_f32(inPtr, slices.length, kMin, kMax, cols, outPtr, cap)
        return new Float32Array(new Float32Array(api.memory.buffer, outPtr, cap))
      } finally {
        api.oq_free_f64(inPtr, slices.length * 8)
        api.oq_free_f32(outPtr, cap)
      }
    },
    fillScenarioGrid(legs, spotShifts, volShifts, horizonDays): Float32Array {
      const cap = spotShifts.length * volShifts.length * SCENARIO_CELL_STRIDE
      const lPtr = api.oq_alloc_f64(legs.length * 9)
      const sPtr = api.oq_alloc_f64(spotShifts.length)
      const vPtr = api.oq_alloc_f64(volShifts.length)
      const oPtr = api.oq_alloc_f32(cap)
      try {
        const lBuf = new Float64Array(api.memory.buffer, lPtr, legs.length * 9)
        for (let i = 0; i < legs.length; i++) {
          const l = legs[i]!
          const o = i * 9
          lBuf[o] = l.isOption ? 1 : 0
          lBuf[o + 1] = l.signedQty
          lBuf[o + 2] = l.multiplier
          lBuf[o + 3] = l.forward
          lBuf[o + 4] = l.strike
          lBuf[o + 5] = l.timeToExpiryYears
          lBuf[o + 6] = l.riskFreeRate
          lBuf[o + 7] = l.volatility
          lBuf[o + 8] = l.isCall ? 1 : 0
        }
        new Float64Array(api.memory.buffer, sPtr, spotShifts.length).set(spotShifts)
        new Float64Array(api.memory.buffer, vPtr, volShifts.length).set(volShifts)
        api.oq_fill_scenario_grid_f32(lPtr, legs.length, sPtr, spotShifts.length, vPtr, volShifts.length, horizonDays, oPtr, cap)
        return new Float32Array(new Float32Array(api.memory.buffer, oPtr, cap))
      } finally {
        api.oq_free_f64(lPtr, legs.length * 9)
        api.oq_free_f64(sPtr, spotShifts.length)
        api.oq_free_f64(vPtr, volShifts.length)
        api.oq_free_f32(oPtr, cap)
      }
    },
    fillGreeksProfile(strike, tYears, r, sigma, isCall, perpHedgeQty, spotPoints): Float32Array {
      const cap = spotPoints.length * GREEKS_PROFILE_STRIDE
      const sPtr = api.oq_alloc_f64(spotPoints.length)
      const oPtr = api.oq_alloc_f32(cap)
      try {
        new Float64Array(api.memory.buffer, sPtr, spotPoints.length).set(spotPoints)
        api.oq_fill_greeks_profile_f32(strike, tYears, r, sigma, isCall ? 1 : 0, perpHedgeQty, sPtr, spotPoints.length, oPtr, cap)
        return new Float32Array(new Float32Array(api.memory.buffer, oPtr, cap))
      } finally {
        api.oq_free_f64(sPtr, spotPoints.length)
        api.oq_free_f32(oPtr, cap)
      }
    },
    evalSpreadToFixScaled(fixScaled, spreadBpsScaled): bigint {
      return api.oq_eval_spread_to_fix_i64(fixScaled, spreadBpsScaled)
    },
    evalLoanAct365Scaled(principalScaled, annualRateBps, days): bigint {
      return api.oq_eval_loan_act365_i64(principalScaled, annualRateBps, days, 0n)
    },
  }
}
