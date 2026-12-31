// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { simHistory } from './sim-history.ts'

const at = Date.UTC(2026, 11, 31, 10)
const times = [at - 86_400_000, at, at + 300_000]

it('uses the fill as anchor and reproduces the same closes in overlapping windows on each venue', () => {
  const a = simHistory('BTCUSDT-PERP.OKX', 60000, at, times)
  const b = simHistory('BTCUSDT-PERP.BINANCE', 60000, at, times)
  expect(a.size).toBe(3)
  expect(a.get(at)).toBe('60000')
  expect(a.get(times[0])).not.toBe(b.get(times[0]))
  expect(simHistory('BTCUSDT-PERP.OKX', 60000, at, times.slice(1))).toEqual(new Map([...a].slice(1)))
})

it('supports simulated FX before the anchor without returning invalid prices', () => {
  const fx = simHistory('USDT/CNY', 7.2, at, [...times, NaN])
  expect(fx.get(at)).toBe('7.2')
  expect(fx.size).toBe(3)
  expect(Number(fx.get(times[0]))).toBeGreaterThan(0)
  expect(fx.get(times[0])).not.toBe('7.2')
  expect(simHistory('USDT/CNY', 0, at, times).size).toBe(0)
})
