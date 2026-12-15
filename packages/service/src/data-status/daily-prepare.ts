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
// 「齐」= 窗口里按交易日历应有的天都已覆盖；源对某段回了空（取数记录是「源返回空」：停牌、上市前）的那一段不算缺，自动补齐不反复去取，
// 只扣掉空应答实际覆盖的区间，缺口后来变长（新的交易日）的部分照补（#2653 审查）。用户点「重试」（retry）连空应答的段也重取：上游可能已经恢复。
// 已知的缝：仓库每个分区只留最近一次取数记录（决策记录 0045 第 11 条），日线一个分区，补了新的一段后旧的空应答记录就被盖掉，
// 下一次（换页面、重开）会把那段再自动取一遍；这一页里不会（前端每只只自动补一次）。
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

/** skipped：这次扣掉的空应答区间（prepare 补完再看时还要扣，免得刚补的新记录盖掉旧的空应答记录后误报缺）。 */
type Look = { status: DailyStatus; remaining: Interval[]; skipped: Interval[] }

/** 从区间里扣掉另一些区间（都按 [from, to)），留下的按先后排。 */
export function subtractIntervals(from: readonly Interval[], cut: readonly Interval[]): Interval[] {
  let pieces = [...from]
  for (const c of cut) {
    pieces = pieces.flatMap((piece) => {
      if (c.to <= piece.from || c.from >= piece.to) return [piece]
      const out: Interval[] = []
      if (c.from > piece.from) out.push({ from: piece.from, to: c.from })
      if (c.to < piece.to) out.push({ from: c.to, to: piece.to })
      return out
    })
  }
  return pieces
}

/**
 * 看一只：窗口里还缺哪些段，合成状态；missing 时交给 prepare 去补。
 * retry 为 false（问、自动补）时扣掉源回过空的区间；为 true（人点重试）时不扣，空应答的段也重取。
 */
async function look(
  scope: DailyScope,
  item: DailyItem,
  known: string | undefined,
  retry = false,
  alsoSkip: readonly Interval[] = [],
): Promise<Look> {
  const { warehouse } = scope
  const series: Series = { schema: SCHEMA, instrument: item.instrument }
  const windowFrom = floorDay(msToNs(scope.now() - DAILY_WINDOW_DAYS * DAY_MS))
  const gaps = await findGaps(warehouse, series, { from: windowFrom, now: scope.now })
  const outcomes = gaps.length ? await warehouse.fetchOutcomes(series) : []
  const calendar = calendarOfInstrument(item.instrument)
  const empty = retry
    ? []
    : [
        ...outcomes
          .filter((o) => o.outcome.result === 'source-returned-empty')
          .map((o) => ({ from: o.outcome.from, to: o.outcome.to })),
        ...alsoSkip,
      ]
  // 扣完只剩非交易日的碎片（周末）不算缺
  const remaining = subtractIntervals(gaps, empty).filter((gap) => expectedDays(calendar, gap.from, gap.to).length > 0)
  const fetched = remaining.map((gap) => ({ gap, last: gapFetchOf(series, outcomes, gap) }))
  const days = remaining.reduce((sum, gap) => sum + expectedDays(calendar, gap.from, gap.to).length, 0)
  const base = { instrument: item.instrument }
  if (remaining.length === 0) {
    const covered = (await warehouse.coverage(series)).some((part) => part.to > windowFrom)
    // 窗口里一段都没覆盖、缺的全是源回过空的：源对这只没有日线
    return { status: { ...base, state: covered || gaps.length === 0 ? 'ready' : 'no_data' }, remaining, skipped: empty }
  }
  const failed = fetched.find(({ last }) => last.kind === 'hit' && last.outcome.result === 'failed')
  if (failed && failed.last.kind === 'hit')
    return {
      status: { ...base, state: 'failed', days, reason: failed.last.outcome.reason ?? '' },
      remaining,
      skipped: empty,
    }
  if (warehouse.readOnly)
    return { status: { ...base, state: 'unsupported', days, reason: 'read_only' }, remaining, skipped: empty }
  const source = known ?? item.source
  if (!source || !scope.sourceById?.(source))
    return { status: { ...base, state: 'unsupported', days, reason: 'no_source' }, remaining, skipped: empty }
  return { status: { ...base, state: 'missing', days }, remaining, skipped: empty }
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

/** 在途的补：键里带仓库对象（测试车道各有一份），同一只品种、同一种补法（自动 / 重试）同时只有一个。 */
const inflight = new WeakMap<Warehouse, Map<string, Promise<DailyStatus>>>()

async function prepareOne(
  scope: DailyScope,
  item: DailyItem,
  known: string | undefined,
  retry: boolean,
  log?: (message: string, error?: unknown) => void,
): Promise<DailyStatus> {
  const first = await look(scope, item, known, retry)
  // 失败过的也再试（用户点了重试才会走到 prepare）；只读、没有源、齐了的不取
  if (first.status.state !== 'missing' && first.status.state !== 'failed') return first.status
  if (scope.warehouse.readOnly) return first.status
  const id = known ?? item.source
  const source = id ? scope.sourceById?.(id) : undefined
  if (!source) return { instrument: item.instrument, state: 'unsupported', reason: 'no_source' }
  const series: Series = { schema: SCHEMA, instrument: item.instrument }
  // 共用的补不跟着某一个请求断开：别的面板可能还在等它
  const signal = new AbortController().signal
  // 清除代次（#2860）：补的期间这只的日 K 被清除了，后面每一段与失败记录都不写回去
  const generation = scope.warehouse.generation(series)
  for (const gap of first.remaining) {
    try {
      await fillSegment(scope.warehouse, source, series, gap, signal, log, generation)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await scope.warehouse.recordFetch(series, { source: source.id, result: 'failed', ...gap, reason }, generation)
      log?.(`自选补日 K ${item.instrument}：${reason}`)
      break
    }
  }
  // 补完再看：这次扣掉的空应答区间照样扣（新的取数记录可能盖掉了旧的空应答记录，见文件头的「已知的缝」）
  return (await look(scope, item, known ?? source.id, false, first.skipped)).status
}

/**
 * 等这个仓库上在途的补都结束（成败都算）：关仓库、删仓库目录之前要等，不然补到一半还在往里写，
 * 删目录会撞上新写的文件（测试车道删车道时就撞过：ENOTEMPTY，#2653 的浏览器测试）。
 */
export async function dailyIdle(warehouse: Warehouse): Promise<void> {
  const running = inflight.get(warehouse)
  while (running && running.size > 0) await Promise.allSettled(running.values())
}

/** retry：人点了重试（连源回过空的段也重取）；不给是自动补齐。 */
export async function prepareDaily(
  scope: DailyScope,
  items: readonly DailyItem[],
  log?: (message: string, error?: unknown) => void,
  retry = false,
): Promise<DailyStatus[]> {
  const running = inflight.get(scope.warehouse) ?? new Map<string, Promise<DailyStatus>>()
  inflight.set(scope.warehouse, running)
  const known = await knownSources(scope.warehouse)
  const out: DailyStatus[] = []
  for (const item of items) {
    const key = `${item.instrument}|${retry ? 'retry' : 'auto'}`
    let job = running.get(key)
    if (!job) {
      job = prepareOne(scope, item, known.get(item.instrument), retry, log).finally(() => running.delete(key))
      running.set(key, job)
    }
    out.push(await job)
  }
  return out
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 请求体 {items: [{instrument, source}], retry?}：1 到 DAILY_BATCH_MAX 只，重复的合成一只；不对的整个回 400。retry 由 parseDailyRetry 读。 */
export const parseDailyRetry = (body: unknown): boolean => isRecord(body) && body.retry === true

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
