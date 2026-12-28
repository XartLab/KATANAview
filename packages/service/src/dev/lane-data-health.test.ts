// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createMainDataStatus } from '../data-status/route.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createLanes } from './lanes.ts'
import { simAdapter } from './sim-source.ts'

// 车道上的体检造数（#2787）走一遍真的 HTTP：车道的模拟行情取模拟沪主板的日 K 与分钟 K，夹具改坏几天，
// GET /data-status/health 按类列出来；POST /data-status/health/refetch 向模拟行情重取那一天，回 fixed。
// 2026-10-16 03:00 UTC（北京 11:00）：10-08 到 10-15 都已定版。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const ADMIN = generateToken()
const NOW = Date.UTC(2026, 9, 16, 3)
const day = (d: number) => Date.UTC(2026, 9, d)
const INSTRUMENT = '605990.XSHG'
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
  return { lanes, port: await service.listen() }
}

const json = (body: unknown) => JSON.stringify(body)

describe('车道上的数据体检', () => {
  it('造数 → 体检按类列出（停牌单列）→ 重取一条坏行与一天分钟缺口都回 fixed', async () => {
    const { port } = await start()
    const admin = { host: `127.0.0.1:${port}`, authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' }
    const made = await send({ port, method: 'POST', path: '/__test/lanes', headers: admin, body: json({ now: NOW }) })
    const lane = JSON.parse(made.body) as { lane: string; token: string }
    const seeded = await send({
      port,
      method: 'POST',
      path: `/__test/lanes/${lane.lane}/data-health`,
      headers: admin,
      body: json({
        instrument: INSTRUMENT,
        from: day(8),
        to: day(16),
        daily: { '2026-10-09': 'high-below', '2026-10-12': 'low-above', '2026-10-14': 'halted' },
        minute: {
          from: day(12),
          to: day(16),
          days: { '2026-10-13': { kind: 'thin', keep: 150 }, '2026-10-14': { kind: 'halted' } },
        },
      }),
    })
    expect(seeded.status).toBe(200)

    const headers = { ...goodHeaders(port, ORIGIN, lane.token), 'content-type': 'application/json' }
    const got = await send({ port, method: 'GET', path: '/data-status/health', headers })
    expect(got.status).toBe(200)
    const health = JSON.parse(got.body) as {
      warehouse: string
      profile: Record<string, unknown>
      groups: { kind: string; total: number; issues: { date: string; schema: string; halt?: string }[] }[]
    }
    const listed = Object.fromEntries(health.groups.map((g) => [g.kind, g.issues.map((i) => `${i.date} ${i.schema}`)]))
    expect(health.warehouse).toBe('ready')
    expect(listed).toEqual({
      'bad-row': ['2026-10-09 ohlcv-1d', '2026-10-12 ohlcv-1d'],
      snapshot: [],
      'minute-gap': ['2026-10-13 ohlcv-1m'],
      // 10-14 日 K 停牌零价、分钟零成交：同一天只算一次停牌
      halted: ['2026-10-14 ohlcv-1d'],
    })
    expect(health.profile).toMatchObject({ coverage: { from: '2026-10-08', to: '2026-10-15' }, tradingDays: 6 })

    for (const item of [
      { kind: 'bad-row', instrument: INSTRUMENT, date: '2026-10-09' },
      { kind: 'minute-gap', instrument: INSTRUMENT, date: '2026-10-13' },
    ]) {
      const done = await send({ port, method: 'POST', path: '/data-status/health/refetch', headers, body: json(item) })
      expect(done.status).toBe(200)
      expect(JSON.parse(done.body).value.result).toBe('fixed')
    }
    const again = await send({
      port,
      method: 'POST',
      path: '/data-status/health/refetch',
      headers,
      body: json({ kind: 'bad-row', instrument: INSTRUMENT, date: '2026-10-09' }),
    })
    expect([again.status, JSON.parse(again.body).error]).toEqual([409, 'no_issue'])
  })
})
