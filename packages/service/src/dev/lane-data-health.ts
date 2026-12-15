// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道上的 A 股数据体检造数（#2787，只在开发 / 测试入口里有）：往车道的本地仓库（lane-data-status.ts 开的那一个）写一段
// 模拟 A 股的日 K 与分钟 K，再按夹具把其中几天改坏——高 < 开、低 > 收、有量的零价、停牌（量 0、开高低 0、收留昨收）、分钟只留前几根、
// 分钟整日零成交。数据本身取自这条车道的模拟行情，来源记 sim，所以「批量重取」走的是真路径：向模拟行情重取那一天，拿到干净的数据。
// 前端不带任何样本（决策记录 0009）：浏览器测试与截图都经 POST /__test/lanes/<lane>/data-health 造数。
// #2859 加的：夹具还能给这只品种的简称与上市日（盖过模拟目录里的，造「退市整理」「新上市」），和车道的每日存档存了哪几天
// （车道没有存档目录；只记日子，不造表的内容）。财务缺期读模拟源自己的 cn.financials（004998 缺 2024 三季报，sim/cn-financials.ts）。

import { barToOhlcv, intervalOfOhlcvSchema } from '@katanaview/market/bars-standard'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import type { ServedFeed, ServedSource } from '@katanaview/market/wire/source'
import type { OhlcvSchemaName, RecordOf } from '@katanaview/market/wire/standard/records'
import { fetchFeedBars } from '../warehouse/bars-store.ts'
import type { Warehouse } from '../warehouse/warehouse.ts'
import type { ArchiveListing, HealthSources } from '../data-status/health-coverage.ts'
import { SIM_SOURCE_ID } from './sim-source.ts'

const DAY_MS = 86_400_000
const DATE = /^\d{4}-\d{2}-\d{2}$/

export type DailyDefect = 'high-below' | 'low-above' | 'zero-price' | 'halted'
export type MinuteDefect = { kind: 'thin'; keep: number } | { kind: 'halted' }

export type DataHealthFixture = {
  /** 模拟 A 股的 ref（如 605990.XSHG）。 */
  instrument: string
  /** 日 K 的区间 [from, to)（毫秒，UTC 日边界）。 */
  from: number
  to: number
  /** 改坏的日子（'YYYY-MM-DD'）；every 是区间里每一天都这样改（压测：一万行、全部停牌）。 */
  daily?: Record<string, DailyDefect>
  every?: DailyDefect
  /** 分钟 K 的区间与改坏的日子；不给就不写分钟。 */
  minute?: { from: number; to: number; days?: Record<string, MinuteDefect>; every?: MinuteDefect }
  /** 盖过模拟目录的简称与上市日（'YYYY-MM-DD'）。 */
  name?: string
  listedOn?: string
  /** 车道的每日存档：数据集编号 → 存了的日子（并进已有的）。 */
  archive?: Record<string, string[]>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const DAILY: ReadonlySet<string> = new Set(['high-below', 'low-above', 'zero-price', 'halted'])
const dayAligned = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value % DAY_MS === 0

function parseMinuteDefect(value: unknown): MinuteDefect | null {
  if (!isRecord(value)) return null
  if (value.kind === 'halted') return { kind: 'halted' }
  if (value.kind === 'thin' && typeof value.keep === 'number' && Number.isInteger(value.keep) && value.keep >= 0)
    return { kind: 'thin', keep: value.keep }
  return null
}

function parseDays<T>(value: unknown, parse: (item: unknown) => T | null): Record<string, T> | null {
  if (value === undefined) return {}
  if (!isRecord(value)) return null
  const out: Record<string, T> = {}
  for (const [date, item] of Object.entries(value)) {
    const parsed = parse(item)
    if (!DATE.test(date) || parsed === null) return null
    out[date] = parsed
  }
  return out
}

function parseArchive(value: unknown): Record<string, string[]> | null {
  if (value === undefined) return {}
  if (!isRecord(value)) return null
  const out: Record<string, string[]> = {}
  for (const [key, days] of Object.entries(value)) {
    if (!/^cn\.[A-Za-z0-9.]+$/.test(key) || !Array.isArray(days)) return null
    if (!days.every((date) => typeof date === 'string' && DATE.test(date))) return null
    out[key] = days as string[]
  }
  return out
}

export function parseHealthFixture(body: unknown): DataHealthFixture | null {
  if (!isRecord(body)) return null
  const { instrument, from, to, daily, every, minute, name, listedOn, archive } = body
  if (typeof instrument !== 'string' || instrument === '' || !dayAligned(from) || !dayAligned(to) || to < from)
    return null
  if (name !== undefined && (typeof name !== 'string' || name === '')) return null
  if (listedOn !== undefined && (typeof listedOn !== 'string' || !DATE.test(listedOn))) return null
  const archived = parseArchive(archive)
  if (!archived) return null
  const days = parseDays(daily, (item) => (typeof item === 'string' && DAILY.has(item) ? (item as DailyDefect) : null))
  if (!days) return null
  if (every !== undefined && (typeof every !== 'string' || !DAILY.has(every))) return null
  const fixture: DataHealthFixture = {
    instrument,
    from,
    to,
    daily: days,
    ...(every ? { every: every as DailyDefect } : {}),
    ...(name === undefined ? {} : { name: name as string }),
    ...(listedOn === undefined ? {} : { listedOn: listedOn as string }),
    ...(Object.keys(archived).length ? { archive: archived } : {}),
  }
  if (minute !== undefined) {
    if (!isRecord(minute) || !dayAligned(minute.from) || !dayAligned(minute.to) || minute.to <= minute.from) return null
    const minuteDays = parseDays(minute.days, parseMinuteDefect)
    const minuteEvery = minute.every === undefined ? undefined : parseMinuteDefect(minute.every)
    if (!minuteDays || minuteEvery === null) return null
    fixture.minute = {
      from: minute.from,
      to: minute.to,
      days: minuteDays,
      ...(minuteEvery ? { every: minuteEvery } : {}),
    }
  }
  return fixture
}

type Bar = RecordOf<OhlcvSchemaName>
/** 一分钱（A 股股票的最小价位 0.01 元，1e-9 定点）：改坏的价差一跳，像真的数据源错，不是差一个纳元。 */
const TICK = 10_000_000n
const dateOf = (bar: Bar) => new Date(Number(bar.hd.ts_event / 1_000_000n)).toISOString().slice(0, 10)

/** 日 K 改坏的样子；prevClose 给停牌（收盘留昨收）。 */
function breakDaily(bar: Bar, defect: DailyDefect, prevClose: bigint): Bar {
  switch (defect) {
    case 'high-below':
      return { ...bar, high: (bar.open < bar.low ? bar.open : bar.low) - TICK }
    case 'low-above':
      return { ...bar, low: (bar.open > bar.close ? bar.open : bar.close) + TICK }
    case 'zero-price':
      return { ...bar, open: 0n }
    case 'halted':
      return { ...bar, open: 0n, high: 0n, low: 0n, close: prevClose, volume: 0n }
  }
}

async function fetchRecords(feed: ServedFeed, schema: OhlcvSchemaName, instrument: string, from: number, to: number) {
  const bars = await fetchFeedBars(
    feed,
    instrument,
    intervalOfOhlcvSchema(schema),
    msToNs(from),
    msToNs(to),
    new AbortController().signal,
  )
  return bars.map((bar) => barToOhlcv(schema, instrument, bar))
}

/** 按夹具写进车道的仓库（整段一次写成覆盖，来源 sim）。同一车道同一段再写一次不变（已覆盖的不再写）。 */
export async function seedDataHealth(warehouse: Warehouse, fixture: DataHealthFixture, feed: ServedFeed) {
  const { instrument } = fixture
  if (fixture.to === fixture.from) return
  const daily = await fetchRecords(feed, 'ohlcv-1d', instrument, fixture.from, fixture.to)
  let prevClose = daily[0]?.close ?? 0n
  const edited = daily.map((bar) => {
    const defect = fixture.daily?.[dateOf(bar)] ?? fixture.every
    const out = defect ? breakDaily(bar, defect, prevClose) : bar
    prevClose = bar.close
    return out
  })
  await warehouse.put({
    schema: 'ohlcv-1d',
    instrument,
    source: SIM_SOURCE_ID,
    records: edited,
    from: msToNs(fixture.from),
    to: msToNs(fixture.to),
  })
  const { minute } = fixture
  if (!minute) return
  const bars = await fetchRecords(feed, 'ohlcv-1m', instrument, minute.from, minute.to)
  const byDay = new Map<string, Bar[]>()
  for (const bar of bars) byDay.set(dateOf(bar), [...(byDay.get(dateOf(bar)) ?? []), bar])
  const records: Bar[] = []
  for (const [date, list] of byDay) {
    const defect = minute.days?.[date] ?? minute.every
    if (!defect) records.push(...list)
    // 停牌：零成交的几根（实时轮询留下的残行，TSP minute_gaps 的那种），日线那天也该是停牌
    else if (defect.kind === 'halted') records.push(...list.slice(0, 30).map((bar) => ({ ...bar, volume: 0n })))
    else records.push(...list.slice(0, defect.keep))
  }
  await warehouse.put({
    schema: 'ohlcv-1m',
    instrument,
    source: SIM_SOURCE_ID,
    records,
    from: msToNs(minute.from),
    to: msToNs(minute.to),
  })
}

/** 一条车道的体检来源（#2859）：模拟源（目录按夹具盖过简称与上市日）与夹具写的每日存档。 */
export type LaneHealth = {
  record(fixture: DataHealthFixture): void
  sources(resolve: () => ServedSource | null | undefined): HealthSources
}

export function createLaneHealth(simId: string): LaneHealth {
  const overrides = new Map<string, { name?: string; listedOn?: string }>()
  const archive = new Map<string, Set<string>>()
  return {
    record(fixture) {
      if (fixture.name !== undefined || fixture.listedOn !== undefined)
        overrides.set(fixture.instrument, {
          ...overrides.get(fixture.instrument),
          ...(fixture.name === undefined ? {} : { name: fixture.name }),
          ...(fixture.listedOn === undefined ? {} : { listedOn: fixture.listedOn }),
        })
      for (const [key, days] of Object.entries(fixture.archive ?? {}))
        archive.set(key, new Set([...(archive.get(key) ?? []), ...days]))
    },
    sources(resolve) {
      return {
        served: (id) => {
          const served = id === simId ? resolve() : undefined
          if (!served?.directory) return served
          const directory = served.directory
          return {
            ...served,
            directory: async () => {
              const found = await directory()
              return {
                ...found,
                instruments: found.instruments.map((item) => ({ ...item, ...overrides.get(item.ref) })),
              }
            },
          }
        },
        archive: async (): Promise<ArchiveListing> =>
          [...archive].map(([key, days]) => ({ key, days: [...days].sort() })),
      }
    },
  }
}
