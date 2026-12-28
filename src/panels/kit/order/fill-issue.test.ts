// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { fillIssue } from './fill-issue'

it('部分成交也逐笔数本金不足，同一根的两次拒单都算，涨停另计', () => {
  const fill = {
    bar: 0,
    time: 10,
    side: 'buy' as const,
    qty: 1,
    price: 100,
    commission: 0,
    trade: 0,
    role: 'entry' as const,
  }
  const cash = { bar: 2, reason: 'no-cash' as const }
  const limit = { bar: 3, reason: 'limit-up' as const }
  expect(fillIssue({ fills: [fill], skipped: [cash, cash, limit] })).toEqual({ kind: 'cash', count: 2 })
  expect(fillIssue({ fills: [], skipped: [limit] })).toEqual({ kind: 'limit-up', count: 1 })
  expect(fillIssue({ fills: [], skipped: [{ bar: 2, reason: 'unfilled' }] })).toEqual({ kind: 'unfilled', count: 1 })
  expect(fillIssue({ fills: [], skipped: [] })).toEqual({ kind: 'empty' })
  expect(fillIssue({ fills: [fill], skipped: [] })).toBeNull()
})
