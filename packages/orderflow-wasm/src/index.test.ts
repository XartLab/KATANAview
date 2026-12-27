// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import vectors from './orderflow.vectors.json' with { type: 'json' }
import {
  createReferenceOrderflowEngine,
  FOOTPRINT_INSTANCE_FLOATS,
  loadOrderflowWasm,
  type OrderflowRule,
  type OrderflowTrade,
} from './index'

const wasmPath = resolve(import.meta.dirname, '../wasm/orderflow.wasm')

describe('@katanaview/orderflow-wasm golden vectors', () => {
  const trades = vectors.trades as readonly OrderflowTrade[]

  it('matches reference engine across all bar rules and UTC EOD resets', () => {
    for (const testCase of vectors.cases) {
      const engine = createReferenceOrderflowEngine({
        rule: testCase.rule as OrderflowRule,
        tickSize: vectors.tickSize,
        valueArea: vectors.valueArea,
      })
      expect(engine).not.toBeNull()
      engine!.pushTrades(trades)
      const actual = engine!.bars()
      expect(actual).toHaveLength(testCase.expected.length)
      for (let i = 0; i < testCase.expected.length; i++) {
        const exp = testCase.expected[i]!
        const got = actual[i]!
        expect(got.openTimeMs).toBe(exp.openTimeMs)
        expect(got.openTick).toBe(exp.openTick)
        expect(got.highTick).toBe(exp.highTick)
        expect(got.lowTick).toBe(exp.lowTick)
        expect(got.closeTick).toBe(exp.closeTick)
        expect(got.volume).toBeCloseTo(exp.volume, 6)
        expect(got.delta).toBeCloseTo(exp.delta, 6)
        expect(got.pocTick).toBe(exp.pocTick)
        expect(got.trades).toBe(exp.trades)
      }
      engine!.dispose()
    }
  })

  it.skipIf(!existsSync(wasmPath))('matches compiled Rust WASM binary and packs 16-float GPU instances', async () => {
    const mod = await loadOrderflowWasm(readFileSync(wasmPath))
    for (const testCase of vectors.cases) {
      const engine = mod.create({
        rule: testCase.rule as OrderflowRule,
        tickSize: vectors.tickSize,
        valueArea: vectors.valueArea,
      })
      expect(engine).not.toBeNull()
      engine!.pushTrades(trades)
      const actual = engine!.bars()
      expect(actual).toHaveLength(testCase.expected.length)
      for (let i = 0; i < testCase.expected.length; i++) {
        const exp = testCase.expected[i]!
        const got = actual[i]!
        expect(got.openTimeMs).toBe(exp.openTimeMs)
        expect(got.closeTick).toBe(exp.closeTick)
        expect(got.volume).toBeCloseTo(exp.volume, 6)
        expect(got.delta).toBeCloseTo(exp.delta, 6)
        expect(got.pocTick).toBe(exp.pocTick)
      }
      const packed = engine!.packFootprintInstances({
        fromBar: 0,
        toBar: actual.length,
        groupTicks: 1,
        basePrice: 100,
        imbalanceRatio: 1.5,
        minImbalanceVol: 1,
      })
      expect(packed.length).toBeGreaterThan(0)
      expect(packed.length % FOOTPRINT_INSTANCE_FLOATS).toBe(0)
      engine!.dispose()
    }
  })
})
