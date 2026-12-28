// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../access.ts'
import { createMainDataStatus } from '../data-status/route.ts'
import type { LimiterSnapshot } from '../exchanges/rate-meter.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createLanes } from './lanes.ts'
import { parseRateLimitFixture } from './lane-rate-limit.ts'
import { simAdapter } from './sim-source.ts'

// 限速排队（#3002）走一遍真的 HTTP：车道的限频夹具里压一串请求 → GET /data-status/rate 看到排队与预计等待 → 排空后回到空闲；
// 假上游回 429 时进冷却、原因是 rate_limited。主范围给了 rate 就出它，没给是空表。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const ADMIN = generateToken()
const running: Service[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function start() {
  const adapters = [simAdapter()]
  const lanes = createLanes({ adapters, main: createScope(adapters, systemClock), adminToken: ADMIN })
  const service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.2.3',
    hub: lanes,
    dev: lanes,
    dataStatus: createMainDataStatus({
      warehouse: Promise.resolve(null),
      sourceOf: () => undefined,
      other: (principal) => lanes.dataStatusOf(principal),
    }),
  })
  running.push(service)
  const port = await service.listen()
  const admin = { host: `127.0.0.1:${port}`, authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' }
  const made = await send({ port, method: 'POST', path: '/__test/lanes', headers: admin, body: '{}' })
  const lane = JSON.parse(made.body) as { lane: string; token: string }
  const push = (body: unknown) =>
    send({
      port,
      method: 'POST',
      path: `/__test/lanes/${lane.lane}/rate-limit`,
      headers: admin,
      body: JSON.stringify(body),
    })
  const rate = async () => {
    const got = await send({
      port,
      method: 'GET',
      path: '/data-status/rate',
      headers: goodHeaders(port, ORIGIN, lane.token),
    })
    expect(got.status).toBe(200)
    return JSON.parse(got.body) as { at: number; limiters: LimiterSnapshot[] }
  }
  return { push, rate, port }
}

describe('车道上的限速排队', () => {
  it('压 6 个、每个隔 100 毫秒：看得到排队与预计等待，排空后回到空闲', async () => {
    const { push, rate } = await start()
    expect((await rate()).limiters).toEqual([])
    expect((await push({ requests: 6, gapMs: 100, latencyMs: 20 })).status).toBe(200)
    const busy = (await rate()).limiters
    expect(busy).toHaveLength(1)
    expect(busy[0]).toMatchObject({ source: 'sim', datasets: ['ohlcv-1d', 'ohlcv-1m'], rpm: 600, burst: 1 })
    expect(busy[0].queued).toBeGreaterThan(0)
    expect(busy[0].etaMs).toBeGreaterThan(0)
    await expect
      .poll(async () => (await rate()).limiters.map((item) => item.queued + item.inflight)[0], { timeout: 5000 })
      .toBe(0)
    const idle = (await rate()).limiters[0]
    expect(idle).toMatchObject({ queued: 0, inflight: 0, etaMs: 0, oldestWaitMs: null, cooling: null })
    expect(idle.minute.sent).toBe(6)
    expect(idle.minute.limited).toBeGreaterThanOrEqual(5)
  })

  it('假上游回 429：连续 3 次进冷却，原因写 rate_limited，冷却中的直接拒掉', async () => {
    const { push, rate } = await start()
    await push({ requests: 5, gapMs: 50, latencyMs: 0, fail: 'rate_limited', coolMs: 30_000 })
    await expect.poll(async () => (await rate()).limiters[0].cooling?.cause, { timeout: 5000 }).toBe('rate_limited')
    await expect.poll(async () => (await rate()).limiters[0].queued, { timeout: 5000 }).toBe(0)
    const cooling = (await rate()).limiters[0]
    expect(cooling.cooling?.reason).toBe('上游回了 429')
    expect(cooling.cooling?.remainingMs).toBeGreaterThan(20_000)
    expect(cooling.minute).toMatchObject({ sent: 3, rejected: 2 })
  })

  it('夹具不合格的不认', () => {
    expect(parseRateLimitFixture({ requests: 0, gapMs: 100, latencyMs: 0 })).toBeNull()
    expect(parseRateLimitFixture({ requests: 3, gapMs: 0, latencyMs: 0 })).toBeNull()
    expect(parseRateLimitFixture({ requests: 3, gapMs: 100, latencyMs: -1 })).toBeNull()
    expect(parseRateLimitFixture({ requests: 2.5, gapMs: 100, latencyMs: 0 })).toBeNull()
    // 定时器最多等 2^31-1 毫秒，再大会被当成 1 毫秒。
    expect(parseRateLimitFixture({ requests: 3, gapMs: 2 ** 31, latencyMs: 0 })).toBeNull()
    expect(parseRateLimitFixture({ requests: 201, gapMs: 1, latencyMs: 60_000 })).not.toBeNull()
    expect(parseRateLimitFixture({ requests: 3, gapMs: 100, latencyMs: 0, fail: 'nope' })).toBeNull()
    expect(parseRateLimitFixture({ requests: 3, gapMs: 100, latencyMs: 0, fail: 'timeout' })).toEqual({
      requests: 3,
      gapMs: 100,
      latencyMs: 0,
      fail: 'timeout',
    })
  })
})

describe('主范围的限速快照', () => {
  it('给了 rate 就出它；没给是空表', async () => {
    const snapshot = { id: 'x:y', source: 'x', upstream: 'X', datasets: ['cn.news'] } as unknown as LimiterSnapshot
    const withRate = createMainDataStatus({
      warehouse: Promise.resolve(null),
      sourceOf: () => undefined,
      rate: () => [snapshot],
    })
    expect((await withRate.of(MAIN_PRINCIPAL))?.rate?.()).toEqual([snapshot])
    const without = createMainDataStatus({ warehouse: Promise.resolve(null), sourceOf: () => undefined })
    expect((await without.of(MAIN_PRINCIPAL))?.rate).toBeUndefined()
  })
})
