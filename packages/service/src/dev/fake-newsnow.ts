// SPDX-License-Identifier: AGPL-3.0-only
// 假的新闻服务（HTTP，本地起）：回放 scripts/record-news-fixtures.mjs 在 newsnow（2233admin/newsnow，eba18ff）真服务上录下的响应
// （e2e/fixtures/news/before.json、after.json），给新闻包运行器的测试和浏览器测试用，不连网络。只在 dev/ 里。
// 按（方法、路径、排好序的查询串、请求体）原样回放。没录到的请求回 500，消息写「没录到这个请求：…」，测试会红，不会悄悄回空表。
// 两种请求可以从录下的那一条精确推出来，不算没录到（derived，见 deriveEntry）：
// - /api/feed/days 的日期区间落在录下的区间里面：录下的逐日条数按日期截一段（每一天各算各的，截出来就是服务会回的那一段）；
//   区间比录下的宽也行，只要录下的区间盖住了录制库里所有条目的日子（LIBRARY_DAYS）：外面那些日子库里本来就没有条目；
// - /api/feed 带 source：同一组别的参数录下的那一页没截断（条数少于 limit）时，按每条的 sourceId 挑出来。
// 库里可能有条目的日子没录到、跨度超过服务的上限、或录下的那一页被 limit 截断了，照旧回 500：那些我们不知道服务会回什么，不编。
// 两个阶段：before（还没加订阅源）与 after（加了本地 RSS 源并采了一轮）。回放到录制时的「添加源」那一条会自动切到 after，
// 测试也可以直接 use('after') 来模拟「新条目进来了」。收到的每个请求都记下来（received），测试据此断言筛选条件真的交给了服务。

import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type NewsPhase = 'before' | 'after'

export type RecordedEntry = {
  method: string
  path: string
  query: Record<string, string>
  body: unknown
  status: number
  response: unknown
  switchesTo?: NewsPhase
}

type Tape = {
  newsnow: string
  recordedAt: string
  constants: Record<string, number>
  entries: RecordedEntry[]
}

export type ReceivedRequest = {
  phase: NewsPhase
  method: string
  path: string
  query: Record<string, string>
  body: unknown
  /** 录到了就是回放的那一条的状态；没录到是 500。 */
  status: number
  /** 录到了，或从录下的那一条精确推出来了（derived）。 */
  recorded: boolean
  derived?: boolean
}

export type FakeNewsnow = {
  /** 假服务的地址（http://127.0.0.1:端口）。 */
  url: string
  /** 收到的请求，按先后。 */
  received: ReceivedRequest[]
  phase(): NewsPhase
  use(phase: NewsPhase): void
  /** 录下的那一条响应（测试拿它对「事件栏与接口一致」）。找不到是 undefined。 */
  recorded(
    request: { method?: string; path: string; query?: Record<string, string>; body?: unknown },
    phase?: NewsPhase,
  ): RecordedEntry | undefined
  /** 录制时 newsnow 里写死的上限（MAX_LIMIT、MAX_KEYWORDS 等），运行器的校验与它核对。 */
  constants(): Record<string, number>
  close(): Promise<void>
}

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'e2e', 'fixtures', 'news')

export function loadNewsTape(phase: NewsPhase, dir = FIXTURES): Tape {
  return JSON.parse(readFileSync(join(dir, `${phase}.json`), 'utf8')) as Tape
}

const sortedQuery = (query: Record<string, string>) =>
  Object.entries(query)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&')

/** 对象键排序后序列化：请求体里键的先后不影响匹配。 */
function canonical(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object')
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`)
      .join(',')}}`
  return JSON.stringify(value)
}

const keyOf = (method: string, path: string, query: Record<string, string>, body: unknown) =>
  `${method.toUpperCase()} ${path}?${sortedQuery(query)}#${canonical(body)}`

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf8')
  if (text === '') return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

type Feed = { items: { sourceId?: unknown }[] } & Record<string, unknown>
type Days = { tradeDateFrom: string; tradeDateTo: string; days: { tradeDate: string }[] } & Record<string, unknown>

const without = (query: Record<string, string>, ...names: string[]) =>
  Object.fromEntries(Object.entries(query).filter(([name]) => !names.includes(name)))
const sameQuery = (a: Record<string, string>, b: Record<string, string>) => sortedQuery(a) === sortedQuery(b)

/**
 * 录制用的 newsnow 库里所有条目所在的交易日（北京时间）。库是 record-news-fixtures.mjs 现建的，不连外网采集（COLLECT_ENABLED=false），
 * 里面只有：金样例 11-22 至 11-27 与填充条目 11-27 09:35 起（scripts/news-fixtures/golden.mjs），
 * after 阶段采进来的本地 RSS 六条 11-27 15:21–15:26（e2e/fixtures/news/katana-e2e.rss）。fake-newsnow.test.ts 对着这两个文件核对它。
 * K 线载入的历史常比录下的区间长（模拟行情的日线从两年前起），图表据此请求更宽的 news.days；那些日子库里没有条目，回录下的这些天就是服务会回的。
 */
export const LIBRARY_DAYS = { from: '2026-11-22', to: '2026-11-27' }

const DAY_MS = 86_400_000
const spanDays = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1

/**
 * 没原样录到的 GET，能不能从录下的某一条精确推出来（规则见文件头）；推不出来是 undefined。
 * 来源：录下的每条都带 sourceId（newsnow 的 /api/feed 按 source 筛的就是它）。合并条目的成员来源算不算命中，
 * newsnow eba18ff 的 server/feed 这里读不到，待核对；这里只认主条目的 sourceId。
 */
export function deriveEntry(
  entries: Iterable<RecordedEntry>,
  method: string,
  path: string,
  query: Record<string, string>,
  /** 服务允许的 news.days 最大跨度（天，含两头；录制时的 MAX_DAYS_SPAN）；超过的服务回错，推不出来。 */
  maxDaysSpan = Infinity,
): RecordedEntry | undefined {
  if (method.toUpperCase() !== 'GET') return undefined
  const list = [...entries].filter((entry) => entry.method === 'GET' && entry.path === path && entry.status === 200)
  if (path === '/api/feed/days') {
    const { tradeDateFrom: from, tradeDateTo: to } = query
    if (!from || !to || from > to || spanDays(from, to) > maxDaysSpan) return undefined
    const rest = without(query, 'tradeDateFrom', 'tradeDateTo')
    // 请求区间里库里可能有条目的那一段（与 LIBRARY_DAYS 的交集）要在录下的区间里面。
    const busyFrom = from > LIBRARY_DAYS.from ? from : LIBRARY_DAYS.from
    const busyTo = to < LIBRARY_DAYS.to ? to : LIBRARY_DAYS.to
    const base = list.find(
      (entry) =>
        sameQuery(without(entry.query, 'tradeDateFrom', 'tradeDateTo'), rest) &&
        (busyFrom > busyTo || (entry.query.tradeDateFrom! <= busyFrom && busyTo <= entry.query.tradeDateTo!)),
    )
    if (!base) return undefined
    const days = base.response as Days
    return {
      ...base,
      query,
      response: {
        ...days,
        tradeDateFrom: from,
        tradeDateTo: to,
        days: days.days.filter((day) => day.tradeDate >= from && day.tradeDate <= to),
      },
    }
  }
  if (path === '/api/feed' && query.source) {
    const wanted = new Set(query.source.split(','))
    const rest = without(query, 'source')
    const base = list.find((entry) => sameQuery(entry.query, rest))
    if (!base) return undefined
    const feed = base.response as Feed
    // 录下的那一页被 limit 截断了（或还有下一页）就不知道后面还有谁：推不出来。
    if (feed.items.length >= Number(base.query.limit ?? Infinity) || (feed.nextCursor ?? null) !== null)
      return undefined
    return {
      ...base,
      query,
      response: { ...feed, items: feed.items.filter((item) => wanted.has(String(item.sourceId))) },
    }
  }
  return undefined
}

export async function startFakeNewsnow(options: { dir?: string; phase?: NewsPhase } = {}): Promise<FakeNewsnow> {
  const tapes: Record<NewsPhase, Map<string, RecordedEntry>> = { before: new Map(), after: new Map() }
  let constants: Record<string, number> = {}
  for (const phase of ['before', 'after'] as const) {
    const tape = loadNewsTape(phase, options.dir)
    constants = tape.constants
    for (const entry of tape.entries) tapes[phase].set(keyOf(entry.method, entry.path, entry.query, entry.body), entry)
  }
  let phase: NewsPhase = options.phase ?? 'before'
  const received: ReceivedRequest[] = []
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const query = Object.fromEntries(url.searchParams)
      const body = await readBody(request)
      const method = request.method ?? 'GET'
      const exact = tapes[phase].get(keyOf(method, url.pathname, query, body))
      const derived = exact
        ? undefined
        : deriveEntry(tapes[phase].values(), method, url.pathname, query, constants.MAX_DAYS_SPAN)
      const entry = exact ?? derived
      const status = entry?.status ?? 500
      received.push({
        phase,
        method,
        path: url.pathname,
        query,
        body,
        status,
        recorded: entry !== undefined,
        ...(derived ? { derived: true } : {}),
      })
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      if (!entry) {
        response.end(
          JSON.stringify({
            message: `没录到这个请求：${keyOf(method, url.pathname, query, body)}（阶段 ${phase}；在 scripts/news-fixtures/requests.mjs 加上再重录）`,
          }),
        )
        return
      }
      response.end(JSON.stringify(entry.response))
      if (entry.switchesTo) phase = entry.switchesTo
    })()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    phase: () => phase,
    use(next) {
      phase = next
    },
    recorded: (request, at = phase) =>
      tapes[at].get(keyOf(request.method ?? 'GET', request.path, request.query ?? {}, request.body ?? null)),
    constants: () => constants,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
