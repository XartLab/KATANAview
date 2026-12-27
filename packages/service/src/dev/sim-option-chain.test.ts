// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { buildSimOptionChain } from './sim-option-chain.ts'

describe('Deterministic simulated BTC-USD option chain (#2566)', () => {
  it('reproduces exact #2566 golden 30D 100000 Call (5713.77, delta 0.528569) and stays deterministic on clock', () => {
    const t0 = 1_766_880_000_000
    const full = buildSimOptionChain(t0)
    expect(full.source).toBe('sim')
    expect(full.rows).toHaveLength(3 * 9 * 2)

    const slice30 = buildSimOptionChain(t0, 30)
    expect(slice30.rows).toHaveLength(18)
    const atmCall = slice30.rows.find((r) => r.strike === 100_000 && r.right === 'call')
    expect(atmCall).toBeDefined()
    expect(Number((atmCall?.markPriceUsd ?? 0).toFixed(2))).toBe(5713.77)
    expect(Number((atmCall?.delta ?? 0).toFixed(6))).toBe(0.528569)

    // Determinism & clock shift
    expect(buildSimOptionChain(t0, 30)).toEqual(slice30)
    const shifted = buildSimOptionChain(t0 + 86_400_000, 30)
    expect(shifted.rows[0]?.expiryMs).toBe((slice30.rows[0]?.expiryMs ?? 0) + 86_400_000)
  })
})
