// SPDX-License-Identifier: AGPL-3.0-only
// Nasdaq 经济日历连接（#634，决策记录 0030）：只提供一个数据集 macro.calendar 的表格数据源，免 Key、只读。
// 上游是 nasdaq.com 网页用的公开接口（api.nasdaq.com），不是有文档的 API，随时可能变；请求与解析在 calendar.ts（出处与改动写在那里）。
// 请求口照 A 股的做法（exchanges/http.ts）：两次请求至少隔 gapMs 加抖动、串行、连续失败熔断、403 不重试；
// 一天一个请求，所以取一个范围按 Nasdaq 的日期逐天问，已问过的天缓存（今天与以后 60 秒，过去的 10 分钟），同一天同时来的请求共用一次
// （上游请求不绑在哪个请求上：一个放弃只拒绝它自己，都放弃了才中止）。
// 范围里任何一天取不到，整个请求失败并写原因，不拿残缺的几天冒充一段。

import { CAPABILITY_IDS, WireError, type Capability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { describeDataset, type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import { IMPORTANCE_LEVELS, MACRO_CALENDAR } from '@katanaview/market/wire/macro'
import { createSharedRequests } from '@katanaview/market/shared-request'
import type { SourceAdapter } from '../../sources.ts'
import { createProvider, decodeJson, UpstreamError, type Provider } from '../http.ts'
import { nasdaqDate, NASDAQ_CALENDAR_URL, NASDAQ_HEADERS, parseNasdaqDay, type CalendarEvent } from './calendar.ts'

export const NASDAQ_SOURCE_ID = 'nasdaq'

const DAY = 86_400_000
const TODAY_TTL = 60_000
const PAST_TTL = 600_000
/** 缓存最多留几天（一次最多问 16 天，留两次的量）。 */
const CACHE_DAYS = 32

export type NasdaqOptions = {
  /** 上游地址（开发入口与测试指向本机的假上游）。 */
  url?: string
  fetch?: typeof fetch
  now?: () => number
  /** 请求间隔毫秒（测试里给 0）。 */
  gapMs?: number
}

const unsupported = (text: string): Capability => ({ ok: false, reason: { code: 'source_unsupported', text } })

export function nasdaqInfo(): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = unsupported('This source only provides the economic calendar')
  capabilities.query = { ok: true }
  return {
    id: NASDAQ_SOURCE_ID,
    venues: ['macro'],
    name: 'Nasdaq economic calendar',
    scope: 'Economic events worldwide',
    note: 'Public web data from nasdaq.com, not a documented API: it can change or throttle without notice. For personal research. Importance is classified by KATANA from the event name; Nasdaq gives none.',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: [
      describeDataset(MACRO_CALENDAR, {
        refresh: { kind: 'interval', seconds: 60 },
        origin: {
          provider: 'nasdaq',
          official: false,
          note: 'nasdaq.com public calendar (times converted to UTC from the UTC-4 clock Nasdaq uses; events without an exact time are left out; importance is a KATANA classification by event name, not Nasdaq rating)',
        },
      }),
    ],
  }
}

/** at 是发出请求的时刻（缓存按它过期）；got 是响应到手的时刻（availableAt 用它，不早于真正拿到）。 */
type Day = { at: number; got: number; events: CalendarEvent[] }

/** 毫秒 → UTC 日期 YYYY-MM-DD。 */
const utcDate = (time: number): string => new Date(time).toISOString().slice(0, 10)

export function createCalendar(provider: Provider, url: string, now: () => number) {
  /** 取到了的天；取失败或被中止的不进来。 */
  const days = new Map<string, Day>()
  // 同一天同时来的请求共用一次上游请求；上游有自己的中止信号，一个请求放弃只拒绝它自己，都放弃了才中止上游。
  const shared = createSharedRequests<Day>()

  /** 一个 Nasdaq 日期的事件：缓存里新鲜的直接给，正在取的加入等它，都没有就问上游。 */
  function day(date: string, signal?: AbortSignal): Promise<Day> {
    const cached = days.get(date)
    const at = now()
    const ttl = date < nasdaqDate(at) ? PAST_TTL : TODAY_TTL
    if (cached && at - cached.at < ttl) return Promise.resolve(cached)
    return shared(
      date,
      async (upstream) => {
        const events = await provider.request(`${url}?date=${date}`, (body) => parseNasdaqDay(date, decodeJson(body)), {
          signal: upstream,
        })
        const entry: Day = { at, got: now(), events }
        days.delete(date)
        days.set(date, entry)
        for (const key of days.keys()) {
          if (days.size <= CACHE_DAYS) break
          days.delete(key)
        }
        return entry
      },
      signal,
    )
  }

  return {
    async query(params: Record<string, unknown>, signal?: AbortSignal): Promise<DatasetTable> {
      const parsed = MACRO_CALENDAR.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const { back = 0, days: span = 7, country = '', importance = 'low' } = parsed.data
      const fetchedAt = now()
      const start = Date.parse(`${utcDate(fetchedAt)}T00:00:00Z`) - back * DAY
      const end = start + span * DAY
      // 事件按 Nasdaq 的钟分天；UTC 范围 [start, end) 覆盖的天逐天问。
      const wanted: string[] = []
      for (let at = start; at < end + DAY; at += DAY) {
        const date = nasdaqDate(at)
        if (!wanted.includes(date)) wanted.push(date)
      }
      const events: { event: CalendarEvent; fetchedAt: number }[] = []
      const stamps: number[] = []
      try {
        for (const date of wanted) {
          const entry = await day(date, signal)
          for (const event of entry.events) events.push({ event, fetchedAt: entry.got })
          stamps.push(entry.got)
        }
      } catch (error) {
        if (!(error instanceof UpstreamError)) throw error
        throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
      }
      const minimum = IMPORTANCE_LEVELS.indexOf(importance)
      const rows: DatasetRow[] = events
        .filter(
          ({ event }) =>
            event.time >= start &&
            event.time < end &&
            (country === '' || event.country === country.toUpperCase()) &&
            IMPORTANCE_LEVELS.indexOf(event.importance) >= minimum,
        )
        .sort((a, b) => a.event.time - b.event.time)
        .map(({ event, fetchedAt: seen }) => ({
          time: event.time,
          country: event.country,
          countryName: event.countryName,
          event: event.event,
          importance: event.importance,
          previous: event.previous,
          forecast: event.forecast,
          actual: event.actual,
          unit: event.unit,
          // 这一行（含公布值）最早能当成已知的时刻：不早于公布，也不早于取到它。
          availableAt: Math.max(event.time, seen),
        }))
      return {
        dataset: MACRO_CALENDAR.id,
        asOf: Math.min(...stamps),
        availableAt: now(),
        source: { provider: 'nasdaq', fallback: false },
        rows,
      }
    },
  }
}

export function nasdaqAdapter(options: NasdaqOptions = {}): SourceAdapter {
  const info = nasdaqInfo()
  const provider = createProvider({
    name: 'Nasdaq economic calendar',
    gapMs: options.gapMs ?? 500,
    jitterMs: options.gapMs === 0 ? 0 : 200,
    headers: NASDAQ_HEADERS,
    fetch: options.fetch,
    now: options.now,
  })
  return {
    info: () => info,
    open: (clock) => {
      const calendar = createCalendar(provider, options.url ?? NASDAQ_CALENDAR_URL, options.now ?? clock.now)
      return {
        query: async (dataset, params, signal) => {
          if (dataset !== MACRO_CALENDAR.id) throw new WireError('not_found', `Nasdaq has no dataset ${dataset}`)
          return calendar.query(params, signal)
        },
      }
    },
  }
}
