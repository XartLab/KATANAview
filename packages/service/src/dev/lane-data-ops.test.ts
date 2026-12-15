// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createMainDataStatus } from '../data-status/route.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createLanes } from './lanes.ts'
import { simAdapter } from './sim-source.ts'

// 数据集操作（#2860）走一遍真的 HTTP：车道的仓库预置 10-01 到 10-05 的模拟日线，
// POST /data-status/ops 是一条 NDJSON 流（started → progress… → done）；立即同步补到已定版的 10-07，扩展历史往前一个月，清除后序列不再列出；
// 取数失败时流里的 done 带着失败原因；没有派生数据的序列「重算」回 409 no_derived；GET /data-status 带各来源的限频计数。
// 2026-10-08 03:00 UTC：模拟加密品种 7×24，已定版到 10-07。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const ADMIN = generateToken()
const NOW = Date.UTC(2026, 9, 8, 3)
const day = (d: number) => Date.UTC(2026, 9, d)
const INSTRUMENT = 'SIM1USDT-PERP.SIM'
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
  return { port: await service.listen() }
}

const json = (body: unknown) => JSON.stringify(body)
type Event = { type: string; [key: string]: unknown }
const events = (body: string) =>
  body
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Event)

describe('车道上的数据集操作', () => {
  it('立即同步、扩展历史、取数失败、清除、重算的 HTTP 流与限频计数', async () => {
    const { port } = await start()
    const admin = { host: `127.0.0.1:${port}`, authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' }
    const made = await send({ port, method: 'POST', path: '/__test/lanes', headers: admin, body: json({ now: NOW }) })
    const lane = JSON.parse(made.body) as { lane: string; token: string }
    const fixture = {
      schema: 'ohlcv-1d',
      instrument: INSTRUMENT,
      from: day(1),
      to: day(6),
      gapFrom: day(6),
      gapTo: day(6),
    }
    const seed = (extra = {}) =>
      send({
        port,
        method: 'POST',
        path: `/__test/lanes/${lane.lane}/data-status`,
        headers: admin,
        body: json({ ...fixture, ...extra }),
      })
    expect((await seed()).status).toBe(200)
    const headers = { ...goodHeaders(port, ORIGIN, lane.token), 'content-type': 'application/json' }
    const op = (body: Record<string, unknown>) =>
      send({
        port,
        method: 'POST',
        path: '/data-status/ops',
        headers,
        body: json({ schema: 'ohlcv-1d', instrument: INSTRUMENT, ...body }),
      })

    // 立即同步：10-06、10-07 两天，一段
    const synced = await op({ op: 'sync' })
    expect(synced.status).toBe(200)
    expect(synced.headers['content-type']).toContain('application/x-ndjson')
    const syncEvents = events(synced.body)
    expect(syncEvents.map((event) => event.type)).toEqual(['started', 'progress', 'progress', 'done'])
    const done = syncEvents.at(-1)!
    expect(done.result).toMatchObject({ kind: 'sync', rows: 2, days: 2, final: '2026-10-07', upToDate: false })
    expect(done.dataset).toMatchObject({ coverage: { from: day(1), to: day(8) }, rows: 7, derived: [] })
    expect(done.rate).toMatchObject({ usedLastMinute: 1, rpm: 60, queuedOps: 0 })

    // GET 带着各来源的限频计数
    const status = JSON.parse((await send({ port, method: 'GET', path: '/data-status', headers })).body) as {
      rates: Record<string, { usedLastMinute: number }>
    }
    expect(status.rates.sim).toMatchObject({ usedLastMinute: 1 })

    // 扩展历史一个月：[09-01, 10-01)，两段
    const extended = events((await op({ op: 'extend', value: 1, unit: 'month' })).body).at(-1)!
    expect(extended.result).toMatchObject({
      kind: 'extend',
      from: Date.UTC(2026, 8, 1),
      to: day(1),
      chunks: 2,
      rows: 30,
    })

    // 来源出错：流照样走完，done 里写着原因
    await seed({ fail: '模拟上游 503' })
    const failed = events((await op({ op: 'extend', value: 1, unit: 'month' })).body).at(-1)!
    expect(failed.result).toMatchObject({ kind: 'extend', failed: '模拟上游 503', rows: 0 })

    // 没有派生数据：重算在开始前就回 409
    const recompute = await op({ op: 'recompute' })
    expect([recompute.status, JSON.parse(recompute.body).error]).toEqual([409, 'no_derived'])

    // 清除：回删了多少；之后序列不再列出
    const cleared = events((await op({ op: 'clear' })).body).at(-1)!
    expect(cleared).toMatchObject({
      type: 'done',
      dataset: null,
      result: { kind: 'clear', from: Date.UTC(2026, 8, 1) },
    })
    const after = JSON.parse((await send({ port, method: 'GET', path: '/data-status', headers })).body) as {
      datasets: unknown[]
    }
    expect(after.datasets).toEqual([])
    const gone = await op({ op: 'sync' })
    expect([gone.status, JSON.parse(gone.body).error]).toEqual([404, 'unknown_series'])
  })
})
