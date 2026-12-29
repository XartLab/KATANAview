// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { SIM_INSTRUMENTS, simBars } from '@katanaview/market/sim'
import { querySimNews } from './sim-news.ts'

it('仿真消息只用已经走完的同品种一分钟，按时间翻页不重复', async () => {
  const now = Date.UTC(2026, 11, 29, 10, 1)
  const { rows } = await querySimNews(now, { limit: 1 })
  const [first] = rows
  expect(first.time).toBe(now - 60000)
  const instrument = SIM_INSTRUMENTS.find((i) => i.ref === first.symbols)!
  const [bar] = simBars(instrument, 'M1', { start: now - 60000, end: now - 60000, now, limit: 1 })
  expect(first.reactionPercent).toBeCloseTo((bar.close / bar.open - 1) * 100)
  const next = await querySimNews(now, { cursor: first.nextCursor })
  const before = await querySimNews(now - 1, {})
  expect(next.rows.map((r) => r.key)).toEqual(before.rows.map((r) => r.key))
  expect(next.rows.some((r) => r.key === first.key)).toBe(false)
})
