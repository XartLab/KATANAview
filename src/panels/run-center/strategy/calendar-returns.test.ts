// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { calendarReturns } from './calendar-returns'

it('compounds intraday returns before grouping weekdays and keeps missing benchmark gaps', () => {
  const start = Date.UTC(2024, 0, 31, 14)
  const t = [0, 1, 1.5, 2, 26].map((h) => start + h * 3600000)
  const { months, weekdays } = calendarReturns(t, [1000, -1000, 500, 300], [0, 0.1, 0.2, null, 0.3], 'Asia/Shanghai')
  expect(months.map((p) => p.label)).toEqual(['2024-01', '2024-02'])
  expect(months[0].gain).toBeCloseTo(-0.01)
  expect(months[0].benchmark).toBeCloseTo(0.2)
  expect(months[1].benchmark).toBeNull()
  expect(months[1].from).toBe(t[2])
  expect(weekdays[2]).toHaveLength(1)
  expect(weekdays[3][0].gain).toBeCloseTo(0.05)
  expect(weekdays[4][0].gain).toBeCloseTo(0.03)
})
