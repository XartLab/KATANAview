// SPDX-License-Identifier: AGPL-3.0-only
// 财经快讯 cn.news（标准定义在 market wire/cn/attention.ts）：金十（jin10.ts）、财联社（cls.ts）、东方财富（eastmoney-news.ts）三家各取最近一批，
// 说法一样的合成一行（data-engine 的 ashare/news.rs，比重点资讯严：宁可重复，不可错合），标题与正文按那里的来源先后取。
// 配了本机 hot-crawler（KATANA_HOT_CRAWLER_URL，#3164）时，它存过的那家先读存档；存档没有、过期或连不上，这一家改为直接抓取，并写明。
// 一家一次只用一条路：存档和直接抓的不掺在一起，编号又是同一套，同一条不会出现两次。来源一律写媒体，不写爬虫。
// 三家各有请求口和 60 秒的缓存：一家坏了不连累别家。缺了哪家写在 source.incomplete；三家都没取到才失败。
// 标题、正文是上游写的文字（Agent 读到按外部内容对待，前端 agent-trust.ts）。

import { ashareNewsReports, type AshareNewsItem } from '@katanaview/data-engine'
import { CN_NEWS } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { createProvider, UpstreamError, type ProviderOptions } from '../http.ts'
import { fetchCls } from './cls.ts'
import { fetchEastmoneyNews } from './eastmoney-news.ts'
import type { AshareEndpoints } from './endpoints.ts'
import { createHotCrawler } from './hot-crawler.ts'
import { fetchJin10 } from './jin10.ts'
import { createTableCache } from './table-cache.ts'

/** 同刷新间隔：60 秒内几个格子（大盘直播、重点资讯）共用一次。 */
const TTL = 60_000
/** 各家请求口的最小间隔：照东方财富几个口的限频（#447 调研笔记）。60 秒才取一次，只在重试时用得上。 */
const GAP_MS = 1200

/**
 * 存档最新一条早于这么久就当爬虫停了。它不给采集时刻，只能看发布时刻；2026-12-26 凌晨（周六）东方财富自己的 200 条里相邻最长隔 20 分钟。
 */
const STALE_MS = 30 * 60_000

/** 一家快讯这一次的结果。 */
export type NewsWay = { provider: string; result: PromiseSettledResult<DatasetTable> }

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const split = (value: unknown): string[] =>
  text(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

/** 快讯的行 → 归并的输入；source 是「news:提供方」。 */
export function newsItems(rows: readonly DatasetRow[], source: string): AshareNewsItem[] {
  return rows.flatMap((row) => {
    const id = text(row.id)
    if (typeof row.time !== 'number' || !Number.isFinite(row.time) || !id) return []
    return [
      {
        id,
        time: row.time,
        title: text(row.title),
        summary: text(row.summary),
        flagged: row.important === true,
        symbols: split(row.symbols),
        source,
      },
    ]
  })
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** 没取到的几家：给 source.incomplete（表的说明是英文，提供方写编号，界面按编号换名字）。 */
export const missingNews = (ways: readonly NewsWay[]): string[] =>
  ways.flatMap(({ provider, result }) =>
    result.status === 'rejected' ? [`Market news unavailable (${provider}): ${errorText(result.reason)}`] : [],
  )

export const gotNews = (ways: readonly NewsWay[]): DatasetTable[] =>
  ways.flatMap(({ result }) => (result.status === 'fulfilled' ? [result.value] : []))

/** 一家都没取到时的错：每家的原因都写上。 */
export function newsFailure(ways: readonly NewsWay[]): unknown {
  const errors = ways.flatMap(({ result }) => (result.status === 'rejected' ? [result.reason as unknown] : []))
  if (errors.length === 1) return errors[0]
  const first = errors.find((error) => error instanceof UpstreamError)
  return new UpstreamError(`几家快讯都没取到：${errors.map(errorText).join('；')}`, first?.failure)
}

/** 几张表合成一张时的来源：哪张改走了备用的路、哪张不全，都带上。 */
export function mergedSource(tables: readonly DatasetTable[], missing: readonly string[]): DatasetTable['source'] {
  const differences = tables.flatMap(({ source }) => (source.fallback ? [source.difference] : []))
  const incomplete = [...missing, ...tables.flatMap(({ source }) => source.incomplete ?? [])]
  return {
    provider: tables.map((table) => table.source.provider).join('+'),
    ...(differences.length > 0
      ? { fallback: true as const, difference: differences.join('; ') }
      : { fallback: false as const }),
    ...(incomplete.length > 0 ? { incomplete: incomplete.join('; ') } : {}),
  }
}

/** 几家的结果归并成 cn.news 的一张表。 */
export function newsTable(ways: readonly NewsWay[]): DatasetTable {
  const got = gotNews(ways)
  if (got.length === 0) throw newsFailure(ways)
  const subjects = new Map(
    got.flatMap((table) => table.rows.map((row) => [text(row.id), split(row.subjects)] as const)),
  )
  // 存档里没有「标没标重点」：一件事只有这样的来源时留空，不写成没标。
  const known = new Set(
    got.flatMap((table) => table.rows.flatMap((row) => (row.important === null ? [] : [text(row.id)]))),
  )
  const rows = ashareNewsReports(got.flatMap((table) => newsItems(table.rows, `news:${table.source.provider}`))).map(
    (event): DatasetRow => ({
      id: event.id,
      time: event.time,
      title: event.title,
      summary: event.summary,
      important: event.ids.some((id) => known.has(id)) ? event.reasons.includes('flagged') : null,
      symbols: event.symbols.join(',') || null,
      subjects: [...new Set(event.ids.flatMap((id) => subjects.get(id) ?? []))].join(',') || null,
      sources: event.sources.map((source) => source.slice('news:'.length)).join(','),
    }),
  )
  return {
    dataset: CN_NEWS.id,
    asOf: Math.max(...got.map((table) => table.asOf)),
    availableAt: Math.max(...got.map((table) => table.availableAt)),
    source: mergedSource(got, missingNews(ways)),
    rows,
  }
}

export const newsSpec = (): DatasetSpec =>
  describeDataset(CN_NEWS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'jin10+cls+eastmoney',
      official: false,
      note: 'Jin10, CLS and Eastmoney market news, identical headlines share one row that lists every outlet (public web data, not official APIs); text is written by the upstream',
    },
  })

type Outlet = {
  id: string
  direct: () => Promise<DatasetRow[]>
  /** 本机存档里也有这一家时先读它。 */
  archive?: () => Promise<DatasetRow[]>
}
type Batch = { rows: DatasetRow[] } & (
  | { fallback: false; incomplete?: string }
  | { fallback: true; difference: string }
)

/** 一家的一批：有存档先读存档，读不到或过期了再直接抓；直接抓也不行、手里还有过期的存档，就给存档并写明。 */
async function readOutlet({ id, direct, archive }: Outlet, now: () => number): Promise<Batch> {
  if (!archive) return { rows: await direct(), fallback: false }
  let kept: DatasetRow[] | null = null
  let why: string
  try {
    kept = await archive()
    // 时刻比现在还晚的是上游写错了，拿它判新旧会把停了的爬虫当成新的。
    const newest = kept.find((row) => (row.time as number) <= now())?.time as number | undefined
    if (newest !== undefined && now() - newest <= STALE_MS) return { rows: kept, fallback: false }
    why = `newest record ${newest === undefined ? 'has a future time' : `is from ${new Date(newest).toISOString()}`}`
  } catch (error) {
    why = errorText(error)
  }
  try {
    const rows = await direct()
    return { rows, fallback: true, difference: `hot-crawler archive not used for ${id} (${why}); read directly` }
  } catch (error) {
    if (kept) return { rows: kept, fallback: false, incomplete: `Stale ${id} archive (${why}); ${errorText(error)}` }
    throw new UpstreamError(
      `${errorText(error)}；本机存档也没读到：${why}`,
      error instanceof UpstreamError ? error.failure : undefined,
    )
  }
}

export function createNews({
  endpoints,
  now = Date.now,
  crawlerUrl,
  ...common
}: {
  endpoints: Pick<AshareEndpoints, 'jin10News' | 'clsNews' | 'eastmoneyNews'>
  now?: () => number
  /** 本机 hot-crawler 的地址；不给就三家都直接抓。 */
  crawlerUrl?: string
} & Pick<ProviderOptions, 'fetch' | 'zone' | 'sleep'>) {
  const cache = createTableCache(now)
  const open = (name: string) => createProvider({ ...common, now, name, gapMs: GAP_MS, jitterMs: 400 })
  const base = crawlerUrl?.trim()
  const crawler = base ? createHotCrawler(base, { fetch: common.fetch, now }) : null
  /* oxlint-disable katana-i18n/no-cjk-literal -- 请求口的名字拼进 Error / 失败原因，不进界面的翻译 */
  const jin10 = open('金十快讯')
  const cls = open('财联社电报')
  const eastmoney = open('东方财富快讯')
  /* oxlint-enable katana-i18n/no-cjk-literal */
  const outlets: Outlet[] = [
    { id: 'jin10', direct: () => fetchJin10(jin10, endpoints.jin10News, now) },
    { id: 'cls', direct: () => fetchCls(cls, endpoints.clsNews) },
    {
      id: 'eastmoney',
      direct: () => fetchEastmoneyNews(eastmoney, endpoints.eastmoneyNews, now),
      ...(crawler ? { archive: crawler } : {}),
    },
  ]
  const table = (outlet: Outlet) =>
    cache(outlet.id, TTL, async () => {
      const { rows, ...how } = await readOutlet(outlet, now)
      const at = now()
      return {
        dataset: CN_NEWS.id,
        asOf: Math.min(at, rows[0].time as number),
        availableAt: at,
        source: { provider: outlet.id, ...how },
        rows,
      }
    })
  /** 每家最近的一批，没归并过（重点资讯拿去跟公告一起归并）。 */
  const ways = async (): Promise<NewsWay[]> => {
    const results = await Promise.allSettled(outlets.map(table))
    return results.map((result, index) => ({ provider: outlets[index].id, result }))
  }
  return { ports: [jin10, cls, eastmoney], ways, query: async (): Promise<DatasetTable> => newsTable(await ways()) }
}
