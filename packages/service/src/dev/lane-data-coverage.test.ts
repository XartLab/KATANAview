// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { readArchiveDir } from '../data-status/health-coverage.ts'
import { createMainDataStatus } from '../data-status/route.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createLanes } from './lanes.ts'
import { simAdapter } from './sim-source.ts'

// 体检的覆盖与停更（#2859）走一遍真的 HTTP：车道的模拟行情写几只 A 股的日 K，停在不同的日子；GET /data-status/health/coverage
// 列出停更（算问题）与不算停更的（停牌中、退市整理），每日存档按交易日查覆盖；选一只品种时再问模拟行情（滞后）与模拟 cn.financials（缺期）。
// 2026-10-16 03:00 UTC（北京周五 11:00）：日 K 已定版到 10-15，存档也定到 10-15；上游保留期从 09-17 起（30 个自然日）。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const ADMIN = generateToken()
const NOW = Date.UTC(2026, 9, 16, 3)
const day = (d: number, month = 9) => Date.UTC(2026, month, d)
const running: Service[] = []
const temps: string[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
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

type Coverage = {
  reference: string
  market: { latest: string; behind: number; series: number }
  stale: { instrument: string; latest: string; behind: number; state: string }[]
  excluded: { instrument: string; latest: string; behind: number; state: string; name: string | null }[]
  lag: { state: string; sourceLatest?: string | null; behind?: number; reason?: string } | null
  financials: {
    state: string
    scan?: { counts: Record<string, number>; periods: { periodEnd: string; state: string }[] }
  } | null
  tables: {
    reference: string
    keepFrom: string
    items: { key: string; stale: boolean; behind: number; missing: unknown[] }[]
  }
}

describe('车道上的覆盖与停更', () => {
  it('全市场：停更单列算问题，停牌中、退市整理不算；选一只：滞后与财务缺期；存档按交易日查', async () => {
    const { port } = await start()
    const admin = { host: `127.0.0.1:${port}`, authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' }
    const made = await send({ port, method: 'POST', path: '/__test/lanes', headers: admin, body: json({ now: NOW }) })
    const lane = JSON.parse(made.body) as { lane: string; token: string }
    const seed = async (body: Record<string, unknown>) => {
      const done = await send({
        port,
        method: 'POST',
        path: `/__test/lanes/${lane.lane}/data-health`,
        headers: admin,
        body: json(body),
      })
      expect(done.status).toBe(200)
    }
    await seed({ instrument: '605990.XSHG', from: day(21, 8), to: day(16) })
    await seed({ instrument: '004998.XSHE', from: day(21, 8), to: day(13) })
    await seed({ instrument: '309790.XSHE', from: day(21, 8), to: day(14), daily: { '2026-10-13': 'halted' } })
    await seed({ instrument: '689990.XSHG', from: day(21, 8), to: day(13), name: '*ST模拟退' })
    await seed({
      instrument: '920999.BJSE',
      from: day(21, 8),
      to: day(16),
      listedOn: '2026-04-20',
      archive: {
        'cn.limitUp': [
          '2026-09-28',
          '2026-09-29',
          '2026-09-30',
          '2026-10-08',
          '2026-10-09',
          '2026-10-12',
          '2026-10-13',
          '2026-10-14',
          '2026-10-15',
        ],
        'cn.dragonTiger': ['2026-09-10', '2026-09-11', '2026-10-09'],
        'cn.auction.0915': ['2026-10-15'],
      },
    })

    const headers = goodHeaders(port, ORIGIN, lane.token)
    const read = async (query = '') => {
      const got = await send({ port, method: 'GET', path: `/data-status/health/coverage${query}`, headers })
      expect(got.status).toBe(200)
      return JSON.parse(got.body) as Coverage
    }
    const all = await read()
    expect(all.reference).toBe('2026-10-15')
    expect(all.market).toEqual({ latest: '2026-10-15', behind: 0, series: 5 })
    expect(all.stale.map((s) => [s.instrument, s.latest, s.behind, s.state])).toEqual([
      ['004998.XSHE', '2026-10-12', 3, 'stale'],
    ])
    expect(all.excluded.map((s) => [s.instrument, s.latest, s.behind, s.state])).toEqual([
      ['689990.XSHG', '2026-10-12', 3, 'delisting'],
      ['309790.XSHE', '2026-10-13', 2, 'halted'],
    ])
    expect(all.lag).toBeNull()
    expect(all.financials).toBeNull()
    // 存档：竞价快照不查；龙虎榜停在 10-09（落后 4 个交易日），09-14 以前缺的有一天在保留期外
    expect(all.tables.keepFrom).toBe('2026-09-17')
    expect(all.tables.items.map((t) => [t.key, t.stale, t.behind])).toEqual([
      ['cn.dragonTiger', true, 4],
      ['cn.limitUp', false, 0],
    ])

    const one = await read('?instrument=004998.XSHE')
    // 本机停在 10-12，模拟行情已定版到 10-15：落后 3 个交易日，停更仍算问题
    expect(one.lag).toMatchObject({ state: 'checked', sourceLatest: '2026-10-15', behind: 3 })
    expect(one.stale.map((s) => s.instrument)).toEqual(['004998.XSHE'])
    // 模拟的 004998 缺 2024 三季报；2026 三季报 10-31 才截止，不算缺
    expect(one.financials?.state).toBe('checked')
    const periods = one.financials?.scan?.periods ?? []
    expect(periods.filter((p) => p.state === 'missing').map((p) => p.periodEnd)).toEqual(['2024-09-30'])
    expect(periods.find((p) => p.periodEnd === '2026-09-30')?.state).toBe('not-due')

    // 北交所新股：上市日以后第一期起查
    const bj = await read('?instrument=920999.BJSE')
    expect(bj.financials?.scan?.periods.map((p) => [p.periodEnd, p.state])).toEqual([
      ['2026-09-30', 'not-due'],
      ['2026-06-30', 'present'],
    ])
    // 跟上了来源：不落后
    expect((await read('?instrument=605990.XSHG')).lag).toMatchObject({ state: 'checked', behind: 0 })
  })

  it('来源回空、连不上写明白，不当 0；财务的逾期披露、上市前单列', async () => {
    const { port } = await start()
    const admin = { host: `127.0.0.1:${port}`, authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' }
    const made = await send({ port, method: 'POST', path: '/__test/lanes', headers: admin, body: json({ now: NOW }) })
    const lane = JSON.parse(made.body) as { lane: string; token: string }
    const seed = async (body: Record<string, unknown>, status = 200) => {
      const done = await send({
        port,
        method: 'POST',
        path: `/__test/lanes/${lane.lane}/data-health`,
        headers: admin,
        body: json(body),
      })
      expect(done.status).toBe(status)
    }
    await seed({ instrument: '605990.XSHG', from: day(21, 8), to: day(16) })
    await seed({
      instrument: '004998.XSHE',
      from: day(21, 8),
      to: day(13),
      sourceDaily: 'empty',
      sourceFinancials: 'empty',
    })
    await seed({
      instrument: '309790.XSHE',
      from: day(21, 8),
      to: day(13),
      sourceDaily: 'down',
      sourceFinancials: 'down',
    })
    // 上市日 2025-08-15：2025 一季报、中报在上市前（招股书里）；2025 三季报 11-03 才公告（逾期）；2025 年报缺
    await seed({
      instrument: '689990.XSHG',
      from: day(21, 8),
      to: day(16),
      listedOn: '2025-08-15',
      sourceFinancials: [
        { periodEnd: '2025-03-31', announceDate: '2025-08-01' },
        { periodEnd: '2025-06-30', announceDate: '2025-08-10' },
        { periodEnd: '2025-09-30', announceDate: '2025-11-03' },
        { periodEnd: '2026-03-31', announceDate: '2026-04-28' },
        { periodEnd: '2026-06-30', announceDate: '2026-08-28' },
      ],
    })
    // 写坏的夹具回 400，不当成没盖
    await seed({ instrument: '605990.XSHG', from: day(21, 8), to: day(16), sourceDaily: 'slow' }, 400)

    const headers = goodHeaders(port, ORIGIN, lane.token)
    const read = async (query = '') => {
      const got = await send({ port, method: 'GET', path: `/data-status/health/coverage${query}`, headers })
      expect(got.status).toBe(200)
      return JSON.parse(got.body) as Coverage
    }
    const empty = await read('?instrument=004998.XSHE')
    // 来源这一段回了空：来源最新是 null（界面写「来源没有这一段」），落后 0 不冒充「跟上了」由界面按 null 区分
    expect(empty.lag).toMatchObject({ state: 'checked', sourceLatest: null, behind: 0 })
    expect(empty.financials).toMatchObject({ state: 'empty' })
    // 问过来源、来源也停在这一天：从停更挪到不算停更
    expect(empty.stale.map((s) => s.instrument)).toEqual([])
    expect(empty.excluded.map((s) => [s.instrument, s.state])).toEqual([['004998.XSHE', 'source-same']])

    const down = await read('?instrument=309790.XSHE')
    expect(down.lag).toMatchObject({ state: 'failed', reason: expect.stringContaining('来源连不上') })
    expect(down.financials).toMatchObject({ state: 'failed', reason: expect.stringContaining('来源连不上') })

    const fin = await read('?instrument=689990.XSHG')
    expect(fin.financials?.scan?.periods.map((p) => [p.periodEnd, p.state])).toEqual([
      ['2026-09-30', 'not-due'],
      ['2026-06-30', 'present'],
      ['2026-03-31', 'present'],
      ['2025-12-31', 'missing'],
      ['2025-09-30', 'late'],
      ['2025-06-30', 'pre-listing'],
      ['2025-03-31', 'pre-listing'],
    ])
  })

  it('存档目录：{日}/{数据集}.json 按数据集收日子，目录不在是空', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'katana-archive-'))
    temps.push(dir)
    for (const [date, keys] of [
      ['2026-10-14', ['cn.limitUp', 'cn.broken']],
      ['2026-10-15', ['cn.limitUp']],
    ] as const) {
      await mkdir(join(dir, date), { recursive: true })
      for (const key of keys) await writeFile(join(dir, date, `${key}.json`), '{}')
    }
    await writeFile(join(dir, 'notes.txt'), '')
    expect(await readArchiveDir(dir)).toEqual([
      { key: 'cn.broken', days: ['2026-10-14'] },
      { key: 'cn.limitUp', days: ['2026-10-14', '2026-10-15'] },
    ])
    expect(await readArchiveDir(join(dir, 'missing'))).toEqual([])
  })
})
