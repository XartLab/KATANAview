// SPDX-License-Identifier: AGPL-3.0-only
// 财经快讯 cn.news（标准定义在 market wire/cn/attention.ts）：金十（jin10.ts）、财联社（cls.ts）、东方财富（eastmoney-news.ts）三家各取最近一批，
// 归并成一件一行。归并用重点资讯同一套规则（data-engine 的 ashare/news.rs），标题与正文按那里的来源先后取。
// 三家各有请求口和 60 秒的缓存：一家坏了不连累别家。缺了哪家写在 source.incomplete；三家都没取到才失败。
// 标题、正文是上游写的文字（Agent 读到按外部内容对待，前端 agent-trust.ts）。

import { ashareKeyNews, type AshareNewsItem } from '@katanaview/data-engine'
import { CN_NEWS } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { createProvider, UpstreamError, type Provider, type ProviderOptions } from '../http.ts'
import { fetchCls } from './cls.ts'
import { fetchEastmoneyNews } from './eastmoney-news.ts'
import type { AshareEndpoints } from './endpoints.ts'
import { fetchJin10 } from './jin10.ts'
import { createTableCache } from './table-cache.ts'

/** 同刷新间隔：60 秒内几个格子（大盘直播、重点资讯）共用一次。 */
const TTL = 60_000
/** 各家请求口的最小间隔：照东方财富几个口的限频（#447 调研笔记）。60 秒才取一次，只在重试时用得上。 */
const GAP_MS = 1200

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

/** 几家的结果归并成 cn.news 的一张表。 */
export function newsTable(ways: readonly NewsWay[]): DatasetTable {
  const got = gotNews(ways)
  if (got.length === 0) throw newsFailure(ways)
  const subjects = new Map(
    got.flatMap((table) => table.rows.map((row) => [text(row.id), split(row.subjects)] as const)),
  )
  const rows = ashareKeyNews(got.flatMap((table) => newsItems(table.rows, `news:${table.source.provider}`))).map(
    (event): DatasetRow => ({
      id: event.id,
      time: event.time,
      title: event.title,
      summary: event.summary,
      important: event.reasons.includes('flagged'),
      symbols: event.symbols.join(',') || null,
      subjects: [...new Set(event.ids.flatMap((id) => subjects.get(id) ?? []))].join(',') || null,
      sources: event.sources.map((source) => source.slice('news:'.length)).join(','),
    }),
  )
  const missing = missingNews(ways)
  return {
    dataset: CN_NEWS.id,
    asOf: Math.max(...got.map((table) => table.asOf)),
    availableAt: Math.max(...got.map((table) => table.availableAt)),
    source: {
      provider: got.map((table) => table.source.provider).join('+'),
      fallback: false,
      ...(missing.length > 0 ? { incomplete: missing.join('; ') } : {}),
    },
    rows,
  }
}

export const newsSpec = (): DatasetSpec =>
  describeDataset(CN_NEWS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'jin10+cls+eastmoney',
      official: false,
      note: 'Jin10, CLS and Eastmoney market news, one row per event with every outlet that reported it (public web data, not official APIs); text is written by the upstream',
    },
  })

export function createNews({
  endpoints,
  now = Date.now,
  ...common
}: {
  endpoints: Pick<AshareEndpoints, 'jin10News' | 'clsNews' | 'eastmoneyNews'>
  now?: () => number
} & Pick<ProviderOptions, 'fetch' | 'zone' | 'sleep'>) {
  const cache = createTableCache(now)
  const open = (name: string) => createProvider({ ...common, now, name, gapMs: GAP_MS, jitterMs: 400 })
  /* oxlint-disable katana-i18n/no-cjk-literal -- 请求口的名字拼进 Error / 失败原因，不进界面的翻译 */
  const outlets: { id: string; port: Provider; load: (port: Provider) => Promise<DatasetRow[]> }[] = [
    { id: 'jin10', port: open('金十快讯'), load: (port) => fetchJin10(port, endpoints.jin10News, now) },
    { id: 'cls', port: open('财联社电报'), load: (port) => fetchCls(port, endpoints.clsNews) },
    {
      id: 'eastmoney',
      port: open('东方财富快讯'),
      load: (port) => fetchEastmoneyNews(port, endpoints.eastmoneyNews, now),
    },
  ]
  /* oxlint-enable katana-i18n/no-cjk-literal */
  const table = ({ id, port, load }: (typeof outlets)[number]) =>
    cache(id, TTL, async () => {
      const rows = await load(port)
      const at = now()
      return {
        dataset: CN_NEWS.id,
        asOf: Math.min(at, rows[0].time as number),
        availableAt: at,
        source: { provider: id, fallback: false },
        rows,
      }
    })
  /** 每家最近的一批，没归并过（重点资讯拿去跟公告一起归并）。 */
  const ways = async (): Promise<NewsWay[]> => {
    const results = await Promise.allSettled(outlets.map(table))
    return results.map((result, index) => ({ provider: outlets[index].id, result }))
  }
  return { ways, query: async (): Promise<DatasetTable> => newsTable(await ways()) }
}
