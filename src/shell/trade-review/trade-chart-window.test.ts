// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { reviewWindow } from './trade-chart-window'

const T = Date.UTC(2026, 11, 30, 3, 0, 30)
it('持仓越久周期越大，开平仓前后都留出走势', () => {
  const short = reviewWindow(T, T + 5 * 60_000)
  expect(short.interval).toBe('M1')
  expect(short.start).toBeLessThan(T - 39 * 60_000)
  expect(short.end).toBeGreaterThan(T + 44 * 60_000)
  expect(reviewWindow(T, T + 9 * 3600_000).interval).toBe('M5')
  expect(reviewWindow(T, T + 30 * 86400_000).interval).toBe('D1')
  expect(reviewWindow(T, T + 5000 * 86400_000).limit).toBe(1000)
})
