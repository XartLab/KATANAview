// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { sourceInfoSchema } from '@katanaview/market/wire/protocol'
import { simAdapter } from './sim-source.ts'

const end = Date.UTC(2026, 9, 6, 12)
const clock = { now: () => end, every: () => () => {} }
const request = { symbol: 'SIM1USDT-PERP.SIM', start: end - 100, end, signal: new AbortController().signal }

it('模拟源声明与复权、重采样后的实际方法一致，支持逐笔覆盖而不冒充本机存档', async () => {
  const adapter = simAdapter()
  const info = sourceInfoSchema.parse(adapter.info())
  expect(info.capabilities.trades).toEqual({ ok: true, coverage: true })
  const feed = adapter.open(clock).feed!
  expect(feed.getTradeBars).toBeUndefined()
  expect(await feed.getTradeCoverage!(request)).toEqual({ from: request.start, rest: 'complete', gaps: [] })
  expect(await feed.getTradeCoverage!({ ...request, end: end + 1 })).toBeNull()
})

it('仅 K 线车道不声明也不暴露逐笔、覆盖和足迹柱', () => {
  const adapter = simAdapter({ barsOnly: true })
  const info = sourceInfoSchema.parse(adapter.info())
  expect(info.capabilities.trades?.ok).toBe(false)
  expect(info.capabilities.trades?.coverage).toBeUndefined()
  const feed = adapter.open(clock).feed!
  expect(feed.getTrades).toBeUndefined()
  expect(feed.getTradeCoverage).toBeUndefined()
  expect(feed.getTradeBars).toBeUndefined()
})
