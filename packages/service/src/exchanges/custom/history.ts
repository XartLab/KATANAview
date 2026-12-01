// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）的历史这一半：实现 0044 的 DataSource.request（一个品种、一个 schema、[start, end)、升序最早的 limit 条）。
// 一次 request 在这里可能是好几次上游请求：paginator 翻页，直到上游给完（游标没了、一页不满）；翻页的上限防的是上游一直给下一页。
// 上游返回的记录按 [start, end) 再切一遍（上游的时间窗参数多半是闭区间，也可能不认），按 ts_event 排好，取最早的 limit 条。
// 取不到、响应对不上配置都报 DataSourceError('unavailable') 带原因，不回空数组冒充（决策记录 0005）。
// 不悄悄截断：history 要么配 paginator（翻到上游给完），要么声明 single_page.max_records（上游单页上限，config.ts 校验）；
// 单页的源返回条数到了上限就报 truncated（limit_order: latest 的上游页里已有早于 start 的记录时除外），不拿一页冒充整个窗口。
// time 翻页拿 rows.at(-1) 当下一页的起点是安全的：mapRecordRows 已按 ts_event 排好，上游倒序给也一样。

import { DataSourceError, type RecordRequest } from '@katanaview/market/wire/standard/source'
import { parseInstrumentId } from '@katanaview/market/wire/standard/venue'
import { type RecordOf, type SchemaName } from '@katanaview/market/wire/standard/records'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import type { CustomHistoryConfig, CustomSourceConfig } from './config.ts'
import { buildRequest, writeSymbol } from './mapping.ts'
import { catalogOf } from './query.ts'
import { mapRecordRows, pick, type ConfigurableSchema, type InstrumentContext } from './records.ts'

/**
 * 一次 request 最多翻多少页。起步值（待定，没有实测）：只是防上游一直给下一页的闸，不是性能依据；
 * 合理值要看真实上游一次历史请求要翻多少页（测量票 #2260）。
 */
export const MAX_PAGES = 1000

export type HistoryDeps = {
  provider: Provider
  token?: string
  signal?: AbortSignal
}

const signatureOf = (record: unknown): string =>
  JSON.stringify(record, (_key, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value))

/** 请求的品种 → 配置里这个源的品种与上下文；不是这个源的场所、不在 instruments 里是 unknown_instrument。 */
export function contextOf(config: CustomSourceConfig, instrument: string): InstrumentContext {
  const parsed = parseInstrumentId(instrument)
  if (!parsed || parsed.venue !== config.venue || !config.instruments.some((item) => item.code === parsed.symbol))
    throw new DataSourceError('unknown_instrument', `${config.name} 没有品种 ${instrument}`)
  return { instrument, symbol: parsed.symbol, venue: parsed.venue }
}

export async function requestHistory<S extends SchemaName>(
  config: CustomSourceConfig,
  schema: ConfigurableSchema,
  history: CustomHistoryConfig,
  request: RecordRequest<S>,
  deps: HistoryDeps,
): Promise<RecordOf<S>[]> {
  const context = contextOf(config, request.instrument)
  if (request.end <= request.start) throw new DataSourceError('bad_request', '终点不晚于起点')
  const catalog = catalogOf(config)
  const { paginator, partition, single_page: singlePage } = history
  const latest = history.limit_order === 'latest'
  let upstreamSymbol: string
  try {
    upstreamSymbol = writeSymbol(request.instrument, partition.format, catalog)
  } catch (error) {
    throw new DataSourceError('unknown_instrument', error instanceof Error ? error.message : String(error))
  }
  const url = history.url.replaceAll('{symbol}', encodeURIComponent(upstreamSymbol))
  const pageSize = paginator && 'page_size' in paginator ? paginator.page_size : undefined
  // 发给上游的 limit：翻页的是每页条数；单页的最早 N 条取 min(limit, 上游单页上限)，最近 N 条的上游要把上限都要来（给小了会丢掉窗口里更早的）。
  const upstreamLimit = singlePage
    ? latest || request.limit === undefined
      ? singlePage.max_records
      : Math.min(request.limit, singlePage.max_records)
    : (pageSize ?? request.limit)
  let upstreamCount = 0
  const collected: RecordOf<ConfigurableSchema>[] = []
  // time 翻页：上一页最后一个时间上已经收下的记录（下一页从这个时间起，闭区间会把它们再给一遍，按次数去掉）。
  let boundary = new Map<string, number>()
  let boundaryTime: bigint | null = null
  let nextStart = request.start
  let cursor: string | null = null
  let page = paginator?.type === 'page' ? paginator.first : 0
  let offset = 0
  for (let pages = 1; ; pages += 1) {
    if (pages > MAX_PAGES)
      throw new DataSourceError('unavailable', `${config.name} 翻了 ${MAX_PAGES} 页还没给完，停了（上限见 history.ts）`)
    const extra: Record<string, string> = {}
    if (partition.param) extra[partition.param] = upstreamSymbol
    if (paginator?.type === 'cursor' && cursor !== null) extra[paginator.param] = cursor
    if (paginator?.type === 'page') extra[paginator.param] = String(page)
    if (paginator?.type === 'offset') extra[paginator.param] = String(offset)
    const limit = upstreamLimit
    let upstream: ReturnType<typeof buildRequest>
    try {
      upstream = buildRequest(
        { ...history, url },
        config.auth,
        { start: nextStart, end: request.end, ...(limit === undefined ? {} : { limit }) },
        deps.token,
        catalog,
        extra,
      )
    } catch (error) {
      throw new DataSourceError('unavailable', error instanceof Error ? error.message : String(error))
    }
    let payload: unknown
    let rows: RecordOf<ConfigurableSchema>[]
    let rawCount = 0
    try {
      payload = await deps.provider.request(upstream.url, decodeJson, {
        signal: deps.signal,
        headers: upstream.headers,
        method: upstream.method,
        ...(upstream.body === undefined ? {} : { body: upstream.body }),
      })
      const list = pick(payload, history.response_path)
      if (!Array.isArray(list))
        throw new UpstreamError(
          `自定义数据源的响应对不上配置：response_path「${history.response_path}」那里不是数组`,
          'format_changed',
        )
      rows = mapRecordRows(schema, context, list, {
        field_map: history.field_map,
        formats: history.formats,
        constants: history.constants,
      })
      rawCount = list.length
      upstreamCount = list.length
    } catch (error) {
      if (error instanceof UpstreamError) throw new DataSourceError('unavailable', error.message)
      throw error
    }
    let fresh = rows
    if (paginator?.type === 'time' && boundaryTime !== null) {
      fresh = rows.filter((record) => {
        if (record.hd.ts_event !== boundaryTime) return true
        const key = signatureOf(record)
        const left = boundary.get(key) ?? 0
        if (left === 0) return true
        boundary.set(key, left - 1)
        return false
      })
    }
    collected.push(...fresh)
    // 是不是最后一页
    if (!paginator) break
    if (paginator.type === 'cursor') {
      const next = pick(payload, paginator.next_path)
      const text = typeof next === 'string' || typeof next === 'number' ? String(next) : ''
      if (text === '') break
      if (text === cursor) throw new DataSourceError('unavailable', `${config.name} 翻页的游标没有变化，停了`)
      cursor = text
    } else {
      if (rawCount < paginator.page_size) break
      if (paginator.type === 'page') page += 1
      else if (paginator.type === 'offset') offset += paginator.page_size
      else {
        const last = rows.at(-1)?.hd.ts_event
        if (last === undefined || fresh.length === 0)
          throw new DataSourceError(
            'unavailable',
            `${config.name} 按时间翻页没有进展（一页的记录全在同一个时间上），停了`,
          )
        if (last >= request.end) break
        boundaryTime = last
        boundary = new Map()
        for (const record of rows)
          if (record.hd.ts_event === last)
            boundary.set(signatureOf(record), (boundary.get(signatureOf(record)) ?? 0) + 1)
        nextStart = last
      }
    }
    if (request.limit !== undefined && collected.length >= request.limit && paginator.type === 'time') {
      // 升序翻页，够了就不再要
      const inWindow = collected.filter(
        (record) => record.hd.ts_event >= request.start && record.hd.ts_event < request.end,
      )
      if (inWindow.length >= request.limit) break
    }
  }
  const inWindow = collected
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => record.hd.ts_event >= request.start && record.hd.ts_event < request.end)
    .sort((a, b) =>
      a.record.hd.ts_event === b.record.hd.ts_event
        ? a.index - b.index
        : a.record.hd.ts_event < b.record.hd.ts_event
          ? -1
          : 1,
    )
    .map(({ record }) => record)
  // 单页：页满了就不知道窗口里还有没有。最早 N 条的上游，满了后面可能还有。最近 N 条的上游，满了窗口起点那头的记录可能被它丢了；
  // 除非页里已经有早于 start 的记录（往回翻过了起点）。数的是上游给的条数、不是窗口里的条数：上游的 end 多半是闭区间，终点那一条也占一个名额。
  if (singlePage && upstreamCount >= singlePage.max_records) {
    const reachedStart = latest && collected.some((record) => record.hd.ts_event < request.start)
    if (!reachedStart)
      throw new DataSourceError(
        'truncated',
        `${config.name} 上游单页上限 ${singlePage.max_records} 条，这个时间窗可能不全，请配 paginator 或缩小时间窗`,
      )
  }
  return (request.limit === undefined ? inWindow : inWindow.slice(0, request.limit)) as RecordOf<S>[]
}
