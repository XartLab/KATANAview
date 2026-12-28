// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  KATANA_ABI_SCHEMAS,
  addScaledDecimal8,
  andThen,
  asEpochSec,
  computeStructLayout,
  emitRustReprCStruct,
  emitWgslStruct,
  epochSecToMs,
  err,
  formatScaledDecimal8,
  mapResult,
  ok,
  parseScaledDecimal8,
  priceToTick,
  subScaledDecimal8,
  tickToPrice,
  tradingError,
  unwrapOr,
} from './index.ts'

function formatRawDecimal8(raw: bigint): string {
  const sign = raw < 0n ? '-' : ''
  const abs = raw < 0n ? -raw : raw
  const whole = abs / 100_000_000n
  const frac = (abs % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '')
  return frac.length > 0 ? `${sign}${whole.toString()}.${frac}` : `${sign}${whole.toString()}`
}

describe('@katanaview/domain-primitives property-based invariants', () => {
  it('round-trips ScaledDecimal8 strings losslessly and preserves additive identity', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -1_000_000_000_000n, max: 1_000_000_000_000n }),
        fc.bigInt({ min: -1_000_000_000_000n, max: 1_000_000_000_000n }),
        (aRaw, bRaw) => {
          const a = parseScaledDecimal8(formatRawDecimal8(aRaw))
          const b = parseScaledDecimal8(formatRawDecimal8(bRaw))
          expect(a.ok).toBe(true)
          expect(b.ok).toBe(true)
          if (!a.ok || !b.ok) return
          expect(a.value).toBe(aRaw)
          expect(formatScaledDecimal8(a.value)).toBe(formatRawDecimal8(aRaw))
          const sum = addScaledDecimal8(a.value, b.value)
          expect(sum.ok).toBe(true)
          if (!sum.ok) return
          const back = subScaledDecimal8(sum.value, b.value)
          expect(back.ok).toBe(true)
          if (back.ok) expect(back.value).toBe(a.value)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('maintains tick quantization symmetry and rejects invalid ticks', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (tick) => {
        const tickSize = 0.25
        const price = tick * tickSize
        const parsed = priceToTick(price, tickSize)
        expect(parsed.ok).toBe(true)
        if (parsed.ok) {
          expect(Number(parsed.value)).toBe(tick)
          expect(tickToPrice(parsed.value, tickSize)).toBeCloseTo(price, 8)
        }
      }),
      { numRuns: 100 },
    )
    expect(priceToTick(100, 0).ok).toBe(false)
    expect(priceToTick(Number.NaN, 0.5).ok).toBe(false)
  })

  it('satisfies Result functor and monad laws and epoch unit conversion', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2_000_000_000 }), (sec) => {
        const s = asEpochSec(sec)
        expect(s.ok).toBe(true)
        if (s.ok) {
          expect(Number(epochSecToMs(s.value))).toBe(sec * 1000)
        }
        const r = mapResult(ok(sec), (x) => x + 1)
        const chained = andThen(r, (x) => ok(x * 2))
        expect(unwrapOr(chained, -1)).toBe((sec + 1) * 2)
      }),
      { numRuns: 100 },
    )
    expect(unwrapOr(err(tradingError('RISK_REJECTED', 'limit exceeded')), 42)).toBe(42)
  })

  it('validates every cross-boundary ABI schema size and 16-byte uniform alignment', () => {
    for (const spec of KATANA_ABI_SCHEMAS) {
      const layout = computeStructLayout(spec)
      expect(layout.matchesExpectedBytes).toBe(true)
      expect(layout.isUniform16Aligned).toBe(true)
      expect(emitWgslStruct(spec)).toContain(`struct ${spec.name}`)
      expect(emitRustReprCStruct(spec)).toContain(`size_of::<${spec.name}>() == ${spec.expectedBytes}`)
    }
  })
})
