// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { MS, makeBars } from '../warehouse/test-support.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import { readCoverageHealth, type HealthScope } from './health-coverage.ts'

// 覆盖与停更（#2859）里 #2861 评审指出的两处：
// 1. 图表刷新走 warehouse.update，当天的日 K 按 UTC 日边界算是暂定帧，不在 coverage() 里；北京 15:30 以后它已定版，最新要算到今天。
// 2. 龙虎榜北京 18:00 才公布、才存（dragon-tiger.ts 的 PUBLISHED_AFTER），15:05–18:00 之间昨天的榜不算停更；别的存档表 15:05 定。
// #3027 评审：只有分钟 K 的品种，财务的来源也要从它的分钟序列找到，不能因为没有日 K 就报「来源不给财务报表」。

const INSTRUMENT = '600000.XSHG'
const ms = (date: string) => Date.parse(`${date}T00:00:00Z`)
const ns = (date: string) => BigInt(ms(date)) * MS
/** 北京时间那一天的几点几分（UTC+8）。 */
const beijing = (date: string, hour: number, minute = 0) => ms(date) + (hour - 8) * 3_600_000 + minute * 60_000

let root: string
let clock = 0
let warehouse: Warehouse

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-coverage-'))
  clock = beijing('2026-10-16', 16)
  warehouse = await openWarehouse({ dir: join(root, 'warehouse'), now: () => clock })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

const scope = (archive: { key: string; days: string[] }[] = []): HealthScope & { warehouse: Warehouse } => ({
  warehouse,
  sourceOf: () => undefined,
  now: () => clock,
  health: { archive: async () => archive },
})
const read = (s = scope()) => readCoverageHealth(s, {}, new AbortController().signal)

describe('覆盖与停更：#2861 评审的两处', () => {
  it('当天的日 K 在暂定帧里：15:30 以后算进最新，盘中不算', async () => {
    // 10-12 到 10-15 闭合写入；10-16（周五）经 update 写入，按 UTC 日边界还是暂定帧
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: INSTRUMENT,
      source: 'sim',
      records: makeBars('ohlcv-1d', INSTRUMENT, ms('2026-10-12'), 4, 1),
      from: ns('2026-10-12'),
      to: ns('2026-10-16'),
    })
    await warehouse.update({
      schema: 'ohlcv-1d',
      instrument: INSTRUMENT,
      source: 'sim',
      fetch: async () => makeBars('ohlcv-1d', INSTRUMENT, ms('2026-10-16'), 1, 2),
    })
    expect((await warehouse.coverage({ schema: 'ohlcv-1d', instrument: INSTRUMENT })).at(-1)?.to).toBe(ns('2026-10-16'))

    const after = await read()
    expect(after.reference).toBe('2026-10-16')
    expect(after.market).toEqual({ latest: '2026-10-16', behind: 0, series: 1 })

    // 同一天盘中（北京 11:00）：今天那一根还没定版，最新是昨天，不算落后
    clock = beijing('2026-10-16', 11)
    const during = await read()
    expect(during.reference).toBe('2026-10-15')
    expect(during.market).toEqual({ latest: '2026-10-15', behind: 0, series: 1 })
  })

  it('龙虎榜按 18:00 定：15:05–18:00 之间昨天的榜不算停更，别的存档表照 15:05', async () => {
    const days = ['2026-10-13', '2026-10-14', '2026-10-15']
    const archive = [
      { key: 'cn.dragonTiger', days },
      { key: 'cn.limitUp', days },
    ]
    clock = beijing('2026-10-16', 16)
    const tables = (await read(scope(archive))).tables!.items
    const byKey = Object.fromEntries(tables.map((t) => [t.key, t]))
    expect(byKey['cn.dragonTiger']).toMatchObject({ reference: '2026-10-15', publishedAt: '18:00', stale: false })
    expect(byKey['cn.limitUp']).toMatchObject({ reference: '2026-10-16', publishedAt: '15:05', stale: true, behind: 1 })

    clock = beijing('2026-10-16', 18, 30)
    const later = Object.fromEntries((await read(scope(archive))).tables!.items.map((t) => [t.key, t]))
    expect(later['cn.dragonTiger']).toMatchObject({ reference: '2026-10-16', stale: true, behind: 1 })
  })

  it('只有分钟 K 的品种：财务照样问这个序列的来源，滞后写「没有日 K」', async () => {
    await warehouse.put({
      schema: 'ohlcv-1m',
      instrument: INSTRUMENT,
      source: 'sim',
      records: makeBars('ohlcv-1m', INSTRUMENT, ms('2026-10-15') + 90 * 60_000, 30, 1),
      from: ns('2026-10-15'),
      to: ns('2026-10-16'),
    })
    const asked: string[] = []
    const withSource: HealthScope & { warehouse: Warehouse } = {
      ...scope(),
      health: {
        archive: async () => [],
        served: (id) => {
          asked.push(id)
          return {
            id,
            query: async () => ({
              dataset: 'cn.financials',
              asOf: clock,
              availableAt: clock,
              source: { provider: id, fallback: false },
              rows: [{ symbol: INSTRUMENT, periodEnd: ms('2026-06-30'), announceDate: ms('2026-08-20') }],
            }),
          } as unknown as ReturnType<NonNullable<NonNullable<HealthScope['health']>['served']>>
        },
      },
    }
    const one = await readCoverageHealth(withSource, { instrument: INSTRUMENT }, new AbortController().signal)
    expect(one.lag).toEqual({ state: 'no-daily' })
    expect(one.financials).toMatchObject({ state: 'checked', source: 'sim' })
    expect(asked).toContain('sim')
  })
})
