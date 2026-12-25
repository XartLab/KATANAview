// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯 cn.keyNews：几家快讯（news.ts，各家没归并过的）与公告 cn.announcements（最新一批）一起取，归并与分层在 data-engine（ashare/news.rs）。
// 哪一家没取到照样给别的，source.incomplete 写缺了谁；全没取到报快讯那一边的错。

import { ashareKeyNews, type AshareNewsItem } from '@katanaview/data-engine'
import { CN_KEY_NEWS } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { gotNews, missingNews, newsFailure, newsItems, type NewsWay } from './news.ts'

export const keyNewsSpec = (provider: string): DatasetSpec =>
  describeDataset(CN_KEY_NEWS, {
    // 同快讯与公告的定时（60 秒）。
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider,
      official: false,
      note: 'Market news and the latest company announcements, merged into events; same as cn.news and cn.announcements',
    },
  })

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 公告的 symbol 认不出交易所的（B 股、基金）是上游的 6 位代码原文，不当品种。 */
export function announcementItems(rows: readonly DatasetRow[], source: string): AshareNewsItem[] {
  return rows.flatMap((row) => {
    const time = num(row.time)
    const id = text(row.id)
    if (time === null || !id) return []
    const symbol = text(row.symbol)
    return [
      {
        id,
        time,
        title: text(row.title),
        summary: '',
        flagged: false,
        symbols: symbol.includes('.') ? [symbol] : [],
        source,
      },
    ]
  })
}

type Way = PromiseSettledResult<DatasetTable>

/** 几家快讯与公告的取数结果 → 一张表。全都失败时抛快讯那一边的错。 */
export function keyNewsTable(news: readonly NewsWay[], announcements: Way): DatasetTable {
  const got = gotNews(news)
  if (got.length === 0 && announcements.status === 'rejected') throw newsFailure(news)
  const ok = [...got, ...(announcements.status === 'fulfilled' ? [announcements.value] : [])]
  const names = new Map<string, string>()
  if (announcements.status === 'fulfilled')
    for (const row of announcements.value.rows) {
      const symbol = text(row.symbol)
      if (symbol.includes('.') && text(row.name)) names.set(symbol, text(row.name))
    }
  const items = [
    ...got.flatMap((table) => newsItems(table.rows, `news:${table.source.provider}`)),
    ...(announcements.status === 'fulfilled'
      ? announcementItems(announcements.value.rows, `announcements:${announcements.value.source.provider}`)
      : []),
  ]
  const rows: DatasetRow[] = ashareKeyNews(items).map((event) => ({
    id: event.id,
    time: event.time,
    firstTime: event.firstTime,
    title: event.title,
    summary: event.summary,
    symbols: event.symbols.join(','),
    names: event.symbols.map((symbol) => names.get(symbol) ?? '').join(','),
    sources: event.sources.join(','),
    count: event.count,
    keywords: event.keywords.join(','),
    reasons: event.reasons.join(','),
  }))
  const incomplete = [
    ...missingNews(news),
    ...(announcements.status === 'rejected' ? [`Announcements unavailable: ${errorText(announcements.reason)}`] : []),
    ...ok.flatMap((table) => table.source.incomplete ?? []),
  ].join('; ')
  const provider = ok.map((table) => table.source.provider).join('+')
  return {
    dataset: CN_KEY_NEWS.id,
    asOf: Math.max(...ok.map((table) => table.asOf)),
    availableAt: Math.max(...ok.map((table) => table.availableAt)),
    source: { provider, fallback: false, ...(incomplete ? { incomplete } : {}) },
    rows,
  }
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function createKeyNews(ways: { news: () => Promise<NewsWay[]>; announcements: () => Promise<DatasetTable> }) {
  return {
    async query(): Promise<DatasetTable> {
      const [news, [announcements]] = await Promise.all([ways.news(), Promise.allSettled([ways.announcements()])])
      return keyNewsTable(news, announcements)
    },
  }
}
