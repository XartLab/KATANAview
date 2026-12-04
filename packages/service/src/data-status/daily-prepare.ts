// SPDX-License-Identifier: AGPL-3.0-only
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { gapFetchOf } from '../data-check/warehouse-check.ts'
import { fillSegment, type BackfillSource } from '../warehouse/backfill.ts'
import { calendarOfInstrument, expectedDays, floorDay } from '../warehouse/calendar.ts'
import { findGaps } from '../warehouse/gaps.ts'
import type { Interval, Series, Warehouse } from '../warehouse/warehouse.ts'

// 自选的缺日 K 按需补齐（TSP W19，口径照 TSP `backend/app/services/daily_bootstrap.py:90-110` 与 `backend/app/api/watchlist.py:156-172`，MIT，2026-12-04 读）：
// - check：只读仓库，看每个品种近一年的日线齐不齐；
// - prepare：缺的段按品种的数据源取回来写进仓库（回补用的同一个 fillSegment，取数结果照样记进取数记录，决策记录 0045 第 11 条），再看一遍。
// 「齐」= 窗口里按交易日历应有的天都已覆盖；源对某段回了空（取数记录是「源返回空」：停牌、上市前）的不算缺，不反复去取。
// 同一个品种同时只补一次：几个面板、几个窗口同时要补同一只，等的是同一个在途的补（不像「重新取」那样回 busy）。

/** 补多长：近 365 天（依据：TSP `daily_bootstrap.py:95` 的 `end - timedelta(days=365)`）。 */
export const DAILY_WINDOW_DAYS = 365
/** 一次最多几只（依据：TSP `api/watchlist.py:156` 的 `max_length=50`）；前端按这个切批。 */
export const DAILY_BATCH_MAX = 50

const DAY_MS = 86_400_000
const SCHEMA = 'ohlcv-1d'

/**
 * ready：近一年齐了；missing：有没取过的交易日（days 天）；no_data：取过，源一根都没给；
 * unsupported：没有能取它的数据源（reason：no_source 不在本机服务里或没装配、read_only 仓库只读）；failed：上次取失败（reason 是原因原文）。
 */
export type DailyState = 'ready' | 'missing' | 'no_data' | 'unsupported' | 'failed'
export type DailyStatus = { instrument: string; state: DailyState; days?: number; reason?: string }
/** 一只品种：ref 与前端认的它的数据源（本机服务里的来源 id，浏览器直连的是 null）。 */
export type DailyItem = { instrument: string; source: string | null }

export type DailyScope = {
  warehouse: Warehouse
  /** 按来源 id 取数据源（没有或没装配是 undefined）。 */
  sourceById?(source: string): BackfillSource | undefined
  now(): number
}

type Look = { status: DailyStatus; remaining: Interval[] }

/** 看一只：窗口里还缺哪些段（去掉源回过空的），合成状态；missing 时交给 prepare 去补。 */
async function look(scope: DailyScope, item: DailyItem, known: string | undefined): Promise<Look> {
  const { warehouse } = scope
  const series: Series = { schema: SCHEMA, instrument: item.instrument }
  const windowFrom = floorDay(msToNs(scope.now() - DAILY_WINDOW_DAYS * DAY_MS))
  const gaps = await findGaps(warehouse, series, { from: windowFrom, now: scope.now })
  const outcomes = gaps.length ? await warehouse.fetchOutcomes(series) : []
  const fetched = gaps.map((gap) => ({ gap, last: gapFetchOf(series, outcomes, gap) }))
  const remaining = fetched
    .filter(({ last }) => !(last.kind === 'hit' && last.outcome.result === 'source-returned-empty'))
    .map(({ gap }) => gap)
  const calendar = calendarOfInstrument(item.instrument)
  const days = remaining.reduce((sum, gap) => sum + expectedDays(calendar, gap.from, gap.to).length, 0)
  const base = { instrument: item.instrument }
  if (remaining.length === 0) {
    const covered = (await warehouse.coverage(series)).some((part) => part.to > windowFrom)
    // 窗口里一段都没覆盖、缺的全是源回过空的：源对这只没有日线
    return { status: { ...base, state: covered || gaps.length === 0 ? 'ready' : 'no_data' }, remaining }
  }
  const failed = fetched.find(
    ({ gap, last }) => remaining.includes(gap) && last.kind === 'hit' && last.outcome.result === 'failed',
  )
  if (failed && failed.last.kind === 'hit')
    return { status: { ...base, state: 'failed', days, reason: failed.last.outcome.reason ?? '' }, remaining }
  if (warehouse.readOnly) return { status: { ...base, state: 'unsupported', days, reason: 'read_only' }, remaining }
  const source = known ?? item.source
  if (!source || !scope.sourceById?.(source))
    return { status: { ...base, state: 'unsupported', days, reason: 'no_source' }, remaining }
  return { status: { ...base, state: 'missing', days }, remaining }
}

/** 仓库里已有序列记的来源（优先于前端给的：同一序列不换来源）。 */
async function knownSources(warehouse: Warehouse): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const series of await warehouse.list())
    if (series.schema === SCHEMA && series.source) out.set(series.instrument, series.source)
  return out
}

export async function checkDaily(scope: DailyScope, items: readonly DailyItem[]): Promise<DailyStatus[]> {
  const known = await knownSources(scope.warehouse)
  const out: DailyStatus[] = []
  for (const item of items) out.push((await look(scope, item, known.get(item.instrument))).status)
  return out
}

/** 在途的补：键里带仓库对象（测试车道各有一份），同一只品种同时只有一个。 */
const inflight = new WeakMap<Warehouse, Map<string, Promise<DailyStatus>>>()

async function prepareOne(
  scope: DailyScope,
  item: DailyItem,
  known: string | undefined,
  log?: (message: string, error?: unknown) => void,
): Promise<DailyStatus> {
  const first = await look(scope, item, known)
  // 失败过的也再试（用户点了重试才会走到 prepare）；只读、没有源、齐了的不取
  if (first.status.state !== 'missing' && first.status.state !== 'failed') return first.status
  if (scope.warehouse.readOnly) return first.status
  const id = known ?? item.source
  const source = id ? scope.sourceById?.(id) : undefined
  if (!source) return { instrument: item.instrument, state: 'unsupported', reason: 'no_source' }
  const series: Series = { schema: SCHEMA, instrument: item.instrument }
  // 共用的补不跟着某一个请求断开：别的面板可能还在等它
  const signal = new AbortController().signal
  for (const gap of first.remaining) {
    try {
      await fillSegment(scope.warehouse, source, series, gap, signal, log)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await scope.warehouse.recordFetch(series, { source: source.id, result: 'failed', ...gap, reason })
      log?.(`自选补日 K ${item.instrument}：${reason}`)
      break
    }
  }
  return (await look(scope, item, known ?? source.id)).status
}

export async function prepareDaily(
  scope: DailyScope,
  items: readonly DailyItem[],
  log?: (message: string, error?: unknown) => void,
): Promise<DailyStatus[]> {
  const running = inflight.get(scope.warehouse) ?? new Map<string, Promise<DailyStatus>>()
  inflight.set(scope.warehouse, running)
  const known = await knownSources(scope.warehouse)
  const out: DailyStatus[] = []
  for (const item of items) {
    let job = running.get(item.instrument)
    if (!job) {
      job = prepareOne(scope, item, known.get(item.instrument), log).finally(() => running.delete(item.instrument))
      running.set(item.instrument, job)
    }
    out.push(await job)
  }
  return out
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 请求体 {items: [{instrument, source}]}：1 到 DAILY_BATCH_MAX 只，重复的合成一只；不对的整个回 400。 */
export function parseDailyItems(body: unknown): DailyItem[] | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null
  if (body.items.length === 0 || body.items.length > DAILY_BATCH_MAX) return null
  const out = new Map<string, DailyItem>()
  for (const raw of body.items) {
    if (!isRecord(raw)) return null
    const { instrument, source } = raw
    // 品种 id 128、来源 id 64：同「重新取」的品种上限（route.ts，待定 #2388）与 A 股能力路由的来源上限（exchanges/ashare/routing.ts 的 MAX_SOURCE_ID）
    if (typeof instrument !== 'string' || instrument === '' || instrument.length > 128) return null
    if (source !== null && (typeof source !== 'string' || source === '' || source.length > 64)) return null
    out.set(instrument, { instrument, source })
  }
  return [...out.values()]
}
