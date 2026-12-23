// SPDX-License-Identifier: AGPL-3.0-only
import {
  archiveCoverage,
  lastSettledDay,
  scanFinancials,
  scanStale,
  sourceLag,
  tradingDaysBehind,
  type ArchiveDay,
  type FinancialScan,
  type StaleInput,
  type StaleState,
} from '@katanaview/market/data-coverage'
import { CLOSE_CUTOFF, haltShape, shanghaiNow } from '@katanaview/market/data-health'
import { beijingDate } from '@katanaview/market/cn-financials'
import { boardOf } from '@katanaview/market/rules'
import { fromFixed, msToNs } from '@katanaview/market/wire/standard/fixed'
import type { ServedSource } from '@katanaview/market/wire/source'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ListedSeries, Warehouse } from '../warehouse/warehouse.ts'
import { SETTLE_MINUTE } from '../exchanges/ashare/archive.ts'
import { PUBLISHED_AFTER } from '../exchanges/ashare/dragon-tiger.ts'
import { inHealthScope, type HealthRow } from './health.ts'
import { MAIN_PRINCIPAL } from '../access.ts'
import type { DataStatusScope, DataStatusService } from './route.ts'

// A 股数据体检的覆盖与停更（#2859，TSP X15）：单标的停更、单标的滞后（本机 vs 来源）、财务缺期、增强表（每日存档）的覆盖与停更。
// 判据都在 packages/market 的 data-coverage.ts（口径见 #2859 的评论），这里只读仓库、问来源、读存档目录，拼成一份给界面。
// 只读（决策记录 0046）：不写仓库、不拿锁、不手改值。问来源的两项（滞后、财务）只在选了一个品种时做：全市场逐只问，
// 东方财富的请求口一次至少 1.2 秒（ashare/index.ts 的 EASTMONEY_GAP_MS），几千只要一个多小时，界面写明「选一个品种才查」。

const DAY_MS = 86_400_000
const clockOf = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
/**
 * 每日存档的定版线：北京时间 15:05 以后那天才存（exchanges/ashare/archive.ts 的 SETTLE_MINUTE / settledAt，收盘后留 5 分钟给上游落定）。
 * 存档的上游大约留 30 个自然日（exchanges/ashare/daily.ts 的 KEEP_DAYS，#447 调研笔记第 3 节）。
 */
const ARCHIVE_SETTLE = clockOf(SETTLE_MINUTE)
/**
 * 比 15:05 晚才公布、晚才存的数据集（#2861 评审）：龙虎榜与全日席位北京时间 18:00 前不存档、当天的回 not_ready
 * （exchanges/ashare/dragon-tiger.ts 的 PUBLISHED_AFTER、archiveDaily）。不按各自的时刻算，15:05–18:00 之间会把昨天的榜误报成停更。
 */
const ARCHIVE_PUBLISHED: Readonly<Record<string, string>> = {
  'cn.dragonTiger': clockOf(PUBLISHED_AFTER),
  'cn.dragonTigerDay': clockOf(PUBLISHED_AFTER),
}
const ARCHIVE_KEEP_DAYS = 30
/** 存档里按交易日存的数据集：cn.xxx。集合竞价的分钟快照（cn.auction.*）、昨日涨停池的竞价快照（cn.prevLimitUp.auction）只在开盘前那几分钟存，不查。 */
const ARCHIVE_KEY = /^cn\.[A-Za-z]+$/

/** 体检要的几样别处的东西：测试车道与主范围各给各的（lanes.ts、dev/run.ts、production.ts），都没有的那项写「查不了」。 */
export type HealthSources = {
  /** 按来源编号取那个数据源（品种目录、数据集）：序列记的来源是谁就问谁。 */
  served?: (sourceId: string) => ServedSource | null | undefined
  /** 每日存档的目录（ashare/archive，exchanges/ashare/archive.ts）；没有数据目录是 undefined。 */
  archiveDir?: string
  /** 测试车道的存档：直接给每个数据集存了哪几天（车道没有存档目录）。 */
  archive?: () => Promise<ArchiveListing>
}

/** 数据状态的范围加体检要的来源。route.ts 的 DataStatusScope 不认这一项，由 withHealthSources 挂上，这里按可选读。 */
export type HealthScope = DataStatusScope & { health?: HealthSources }

export type ArchiveListing = { key: string; days: string[] }[]

/** 体检要的来源挂到主范围上（车道的范围在 lanes.ts 里自己挂）。 */
export function withHealthSources(service: DataStatusService, main: HealthSources | undefined): DataStatusService {
  if (!main) return service
  return {
    async of(principal) {
      const scope = await service.of(principal)
      return scope && principal === MAIN_PRINCIPAL ? { ...scope, health: main } : scope
    },
  }
}

/** 读存档目录：{日}/{数据集}.json。目录不在是空表。 */
export async function readArchiveDir(dir: string): Promise<ArchiveListing> {
  let dates: string[]
  try {
    dates = (await readdir(dir)).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const byKey = new Map<string, string[]>()
  for (const date of dates.sort()) {
    const files = await readdir(join(dir, date)).catch(() => [] as string[])
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      const key = file.slice(0, -'.json'.length)
      byKey.set(key, [...(byKey.get(key) ?? []), date])
    }
  }
  return [...byKey].map(([key, days]) => ({ key, days }))
}

export type StaleIssue = {
  id: string
  instrument: string
  /** 简称（目录查得到才有）。 */
  name: string | null
  source: string | null
  /** 仓库里最后一根日 K 那天。 */
  latest: string
  behind: number
  state: StaleState
  /** 最后一根日 K（原始行）。 */
  row: HealthRow | null
}

export type LagCheck =
  | { state: 'checked'; source: string; local: string; sourceLatest: string | null; behind: number; from: string }
  | { state: 'no-daily' }
  | { state: 'no-source'; source: string | null }
  | { state: 'failed'; source: string; reason: string }

export type FinancialCheck =
  | { state: 'checked'; source: string; listedOn: string | null; scan: FinancialScan }
  | { state: 'not-stock' }
  | { state: 'no-source'; source: string | null }
  /** 来源回了一张空表：来源没有这只票的报表（不当 0 缺）。 */
  | { state: 'empty'; source: string }
  | { state: 'failed'; source: string; reason: string }

export type TableCheck = {
  key: string
  /** 这张表的参照日：按它自己的公布时刻（publishedAt，北京时间）算的最近一个已定的交易日。 */
  reference: string
  publishedAt: string
  coverage: { from: string; to: string; days: number } | null
  behind: number
  stale: boolean
  missing: ArchiveDay[]
}

export type CoverageHealth = {
  at: number
  today: string
  /** 日 K 的参照日：最近一个已定版（北京时间 15:30）的交易日。 */
  reference: string
  /** 全市场（本机所有 A 股日 K）最新与它落后参照日几个交易日。 */
  market: { latest: string | null; behind: number; series: number }
  /** 停更（算问题）与不算停更、单列的（退市整理、停牌中、来源也停在这天）。 */
  stale: StaleIssue[]
  excluded: StaleIssue[]
  /** 单标的的两项：没选品种是 null。 */
  lag: LagCheck | null
  financials: FinancialCheck | null
  /** 每日存档：没有存档是 null。 */
  tables: { reference: string; keepFrom: string; items: TableCheck[] } | null
}

const dateOfNs = (ns: bigint) => new Date(Number(ns / 1_000_000n)).toISOString().slice(0, 10)
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * 仓库里一个日 K 序列不晚于 reference（已定版的参照日）的最后一根：从参照日往前，一次读 64 天，读到为止，最早到覆盖的起点。
 * 不按闭合覆盖的尾巴读（#2861 评审）：图表刷新走 warehouse.update，当天的日 K 按 UTC 日边界算是暂定帧，
 * 北京 15:30 以后已经收盘定版，却还不在 coverage() 里；readColumns 读得到暂定帧，再用参照日把盘中那一根挡在外面。
 */
async function lastDaily(warehouse: Warehouse, series: ListedSeries, reference: string) {
  const intervals = await warehouse.coverage(series)
  const step = msToNs(64 * DAY_MS)
  const top = msToNs(Date.parse(`${reference}T00:00:00Z`) + DAY_MS)
  // 下限：闭合覆盖的起点；一段闭合的都没有（只有暂定帧）就只看参照日往前一个窗口
  const floor = intervals.length > 0 && intervals[0].from < top ? intervals[0].from : top - step
  for (let end = top; end > floor; end -= step) {
    const start = end - step > floor ? end - step : floor
    const columns = await warehouse.readColumns({ ...series, start, end })
    if (columns.rows === 0) continue
    const r = columns.rows - 1
    const row: HealthRow = {
      open: fromFixed(columns.open[r]),
      high: fromFixed(columns.high[r]),
      low: fromFixed(columns.low[r]),
      close: fromFixed(columns.close[r]),
      volume: Number(columns.volume[r]) / 10 ** columns.qtyDecimals[r],
    }
    return { date: dateOfNs(columns.ts[r]), row }
  }
  return null
}

async function directoryOf(served: ServedSource | null | undefined) {
  try {
    return (await served?.directory?.())?.instruments ?? []
  } catch {
    return []
  }
}

async function checkLag(
  scope: HealthScope,
  series: ListedSeries,
  local: string | null,
  settled: string,
  signal: AbortSignal,
): Promise<LagCheck> {
  if (local === null) return { state: 'no-daily' }
  const source = scope.sourceOf(series)
  if (!source) return { state: 'no-source', source: series.source ?? null }
  // 取「本机最后一根那天 → 现在」：来源比本机新的都在这一段里；本机那天也取，来源连那天都没有就是来源这一段回了空
  const from = Date.parse(`${local}T00:00:00Z`)
  try {
    const records = await source.fetch(series, msToNs(from), msToNs(scope.now()), signal)
    const lag = sourceLag(
      local,
      records.map((record) => dateOfNs(record.hd.ts_event)),
      settled,
    )
    return { state: 'checked', source: source.id, local, from: local, ...lag }
  } catch (error) {
    if (signal.aborted) throw error
    return { state: 'failed', source: source.id, reason: reasonOf(error) }
  }
}

async function checkFinancials(
  scope: HealthScope,
  instrument: string,
  sourceId: string | null,
  listedOn: string | null,
  today: string,
  signal: AbortSignal,
): Promise<FinancialCheck> {
  const [symbol, venue] = instrument.split('.')
  if (!venue || boardOf(venue, symbol) === null) return { state: 'not-stock' }
  const served = sourceId ? scope.health?.served?.(sourceId) : undefined
  if (!sourceId || !served?.query) return { state: 'no-source', source: sourceId }
  try {
    const table = await served.query('cn.financials', { symbol: instrument }, signal)
    const rows = table.rows.flatMap((row) =>
      typeof row.periodEnd === 'number'
        ? [
            {
              periodEnd: beijingDate(row.periodEnd),
              announceDate: typeof row.announceDate === 'number' ? beijingDate(row.announceDate) : null,
            },
          ]
        : [],
    )
    if (rows.length === 0) return { state: 'empty', source: table.source.provider }
    return {
      state: 'checked',
      source: table.source.provider,
      listedOn,
      scan: scanFinancials(rows, { today, listedOn }),
    }
  } catch (error) {
    if (signal.aborted) throw error
    return { state: 'failed', source: sourceId, reason: reasonOf(error) }
  }
}

async function checkTables(sources: HealthSources | undefined, now: number): Promise<CoverageHealth['tables']> {
  const listing = sources?.archive
    ? await sources.archive()
    : sources?.archiveDir
      ? await readArchiveDir(sources.archiveDir)
      : null
  if (listing === null) return null
  const reference = lastSettledDay(now, ARCHIVE_SETTLE)
  const keepFrom = new Date(Date.parse(`${shanghaiNow(now).date}T00:00:00Z`) - (ARCHIVE_KEEP_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10)
  const items = listing
    .filter((entry) => ARCHIVE_KEY.test(entry.key))
    .map((entry) => {
      const publishedAt = ARCHIVE_PUBLISHED[entry.key] ?? ARCHIVE_SETTLE
      const own = publishedAt === ARCHIVE_SETTLE ? reference : lastSettledDay(now, publishedAt)
      return {
        key: entry.key,
        reference: own,
        publishedAt,
        ...archiveCoverage(entry.days, { reference: own, keepFrom }),
      }
    })
    .sort(
      (a, b) => Number(b.stale) - Number(a.stale) || b.missing.length - a.missing.length || a.key.localeCompare(b.key),
    )
  return { reference, keepFrom, items }
}

/** 本地仓库里 A 股日 K 的停更，加（选了品种时）这个品种的滞后与财务缺期，加每日存档的覆盖。 */
export async function readCoverageHealth(
  scope: HealthScope & { warehouse: Warehouse },
  filter: { instrument?: string },
  signal: AbortSignal,
): Promise<CoverageHealth> {
  const { warehouse } = scope
  const at = scope.now()
  const today = shanghaiNow(at).date
  const reference = lastSettledDay(at, CLOSE_CUTOFF)
  const listed = (await warehouse.list()).filter(inHealthScope)
  const daily = listed.filter((s) => s.schema === 'ohlcv-1d')
  // 财务的来源：选中品种已有的任一序列（日 K 优先，只有分钟 K 也行，#3027 评审）；日 K 只用来查停更与滞后
  const financialSource =
    filter.instrument === undefined
      ? null
      : ([...daily, ...listed].find((s) => s.instrument === filter.instrument && s.source)?.source ?? null)
  const names = new Map<string, { name: string | null; listedOn: string | null }>()
  const sourceIds = [...daily.map((s) => s.source), financialSource].filter((s): s is string => !!s)
  for (const sourceId of new Set(sourceIds))
    for (const instrument of await directoryOf(scope.health?.served?.(sourceId)))
      names.set(instrument.ref, { name: instrument.name ?? null, listedOn: instrument.listedOn ?? null })

  const last = new Map<string, { date: string; row: HealthRow } | null>()
  for (const series of daily) last.set(series.instrument, await lastDaily(warehouse, series, reference))
  const picked = filter.instrument === undefined ? undefined : daily.find((s) => s.instrument === filter.instrument)
  const lag = filter.instrument
    ? picked
      ? await checkLag(scope, picked, last.get(picked.instrument)?.date ?? null, reference, signal)
      : { state: 'no-daily' as const }
    : null

  const inputs: StaleInput[] = daily.flatMap((series) => {
    const found = last.get(series.instrument)
    if (!found) return []
    const row = found.row
    return [
      {
        instrument: series.instrument,
        latest: found.date,
        lastHalted: haltShape({ symbol: series.instrument, date: found.date, ...row }) !== null,
        name: names.get(series.instrument)?.name ?? null,
        ...(series === picked && lag?.state === 'checked' ? { sourceLatest: lag.sourceLatest } : {}),
      },
    ]
  })
  const scan = scanStale(inputs)
  const issues = scan.rows.map((row): StaleIssue => {
    const series = daily.find((s) => s.instrument === row.instrument)!
    return {
      id: `stale|${row.instrument}`,
      instrument: row.instrument,
      name: names.get(row.instrument)?.name ?? null,
      source: series.source ?? null,
      latest: row.latest,
      behind: row.behind,
      state: row.state,
      row: last.get(row.instrument)?.row ?? null,
    }
  })
  // 选了品种时只列这一只（全市场最新仍按全部序列算）
  const shown = filter.instrument ? issues.filter((issue) => issue.instrument === filter.instrument) : issues

  const financials = filter.instrument
    ? await checkFinancials(
        scope,
        filter.instrument,
        financialSource,
        names.get(filter.instrument)?.listedOn ?? null,
        today,
        signal,
      )
    : null

  return {
    at,
    today,
    reference,
    market: {
      latest: scan.marketLatest,
      behind: tradingDaysBehind(scan.marketLatest, reference),
      series: inputs.length,
    },
    stale: shown.filter((issue) => issue.state === 'stale'),
    excluded: shown.filter((issue) => issue.state !== 'stale'),
    lag,
    financials,
    tables: await checkTables(scope.health, at),
  }
}
