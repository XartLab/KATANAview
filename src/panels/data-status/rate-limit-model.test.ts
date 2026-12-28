// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseRateStatus, type RateLimiter } from '../../connections/sources/data-status'
import type { Row } from './data-status-model'
import { limiterFor, queueCell, rowKey, secondsOf, sharedWith, tokenLevel } from './rate-limit-model'

const limiter = (patch: Partial<RateLimiter> = {}): RateLimiter => ({
  id: 'ashare:腾讯行情',
  source: 'ashare',
  upstream: '腾讯行情',
  datasets: ['ohlcv-1m', 'ohlcv-1d', 'cn.snapshot'],
  rpm: 400,
  burst: 1,
  tokens: 1,
  queued: 0,
  inflight: 0,
  oldestWaitMs: null,
  etaMs: 0,
  cooling: null,
  minute: { sent: 0, limited: 0, rejected: 0, remaining: 400 },
  ...patch,
})

const stored = (source: string | null, schema = 'ohlcv-1d'): Row => ({
  kind: 'stored',
  id: `${schema}|600519.XSHG`,
  status: {
    id: `${schema}|600519.XSHG`,
    schema,
    instrument: '600519.XSHG',
    source,
    coverage: null,
    gapCount: 0,
    gapDays: 0,
    gaps: [],
    lastFetch: null,
    outcomes: [],
    outcomesTotal: 0,
    light: 'ok',
  },
})
const declared: Row = {
  kind: 'declared',
  id: 'declared|my|cn.indices',
  source: 'my',
  name: 'My',
  schema: 'cn.indices',
  how: { type: 'table' },
}

describe('一行对应哪个限频器', () => {
  it('来源相同、数据集在清单里才对上；仓库没记来源的没有', () => {
    expect(rowKey(stored('ashare'))).toEqual({ source: 'ashare', dataset: 'ohlcv-1d' })
    expect(rowKey(declared)).toEqual({ source: 'my', dataset: 'cn.indices' })
    expect(rowKey(stored(null))).toBeNull()
    const tencent = limiter()
    expect(limiterFor(stored('ashare'), [tencent])).toBe(tencent)
    expect(limiterFor(stored('sim'), [tencent])).toBeNull()
    expect(limiterFor(stored('ashare', 'ohlcv-1h'), [tencent])).toBeNull()
    expect(limiterFor(stored(null), [tencent])).toBeNull()
  })
  it('对上几个时取最堵的：冷却压过排队，再比预计等待', () => {
    const quiet = limiter({ id: 'a' })
    const queued = limiter({ id: 'b', queued: 3, etaMs: 4000 })
    const longer = limiter({ id: 'c', queued: 1, etaMs: 9000 })
    const cooling = limiter({
      id: 'd',
      cooling: { remainingMs: 1000, cause: 'timeout', reason: '请求超时', failures: 3 },
    })
    expect(limiterFor(stored('ashare'), [quiet, queued])?.id).toBe('b')
    expect(limiterFor(stored('ashare'), [quiet, queued, longer])?.id).toBe('c')
    expect(limiterFor(stored('ashare'), [queued, cooling, longer])?.id).toBe('d')
    expect(limiterFor(stored('ashare'), [quiet, limiter({ id: 'e' })])?.id).toBe('a')
  })
})

describe('单元格', () => {
  it('空闲、排队（约几秒向上取整）、冷却压过排队', () => {
    expect(queueCell(limiter())).toEqual({ kind: 'idle' })
    expect(queueCell(limiter({ inflight: 1 }))).toEqual({ kind: 'idle' })
    expect(queueCell(limiter({ queued: 3, etaMs: 11_001, oldestWaitMs: 4200 }))).toEqual({
      kind: 'queued',
      count: 3,
      seconds: 12,
      waited: 5,
    })
    expect(
      queueCell(
        limiter({
          queued: 2,
          cooling: { remainingMs: 39_500, cause: 'rate_limited', reason: '上游回了 429', failures: 3 },
        }),
      ),
    ).toEqual({ kind: 'cooling', seconds: 40, cause: 'rate_limited', reason: '上游回了 429', failures: 3 })
    expect(secondsOf(1)).toBe(1)
    expect(secondsOf(0)).toBe(0)
  })
  it('共用上游的别的数据集不含自己；令牌条的读数向下取一位小数，不限的口没有', () => {
    expect(sharedWith(stored('ashare'), limiter())).toEqual(['ohlcv-1m', 'cn.snapshot'])
    expect(tokenLevel(limiter({ tokens: 0.96 }))).toEqual({ tokens: 0.9, max: 1 })
    expect(tokenLevel(limiter({ rpm: null }))).toBeNull()
  })
})

describe('快照的形状', () => {
  it('认得的照收，形状不对的那一个跳过，不编', () => {
    const good = limiter({ cooling: { remainingMs: 5, cause: 'refused', reason: 'x', failures: 3 } })
    const parsed = parseRateStatus({
      at: 1,
      limiters: [
        good,
        { ...good, queued: -1 },
        { ...good, cooling: { ...good.cooling, cause: 'nope' } },
        // 排着队却没有最早一条的等待时长：不编 0。
        { ...good, queued: 2, oldestWaitMs: null },
      ],
    })
    expect(parsed).toEqual({ at: 1, limiters: [good] })
    expect(parseRateStatus({ limiters: [] })).toBeNull()
  })
})
