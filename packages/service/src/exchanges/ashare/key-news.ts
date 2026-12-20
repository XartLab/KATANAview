// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯 cn.keyNews：快讯 cn.news 与公告 cn.announcements（最新一批）一起取，归并与分层在 data-engine（ashare/news.rs）。
// 一路没取到照样给另一路，source.incomplete 写缺了哪一路；两路都没取到报快讯那一路的错。

import { ashareKeyNews, type AshareNewsItem } from '@katanaview/data-engine'
import { CN_KEY_NEWS } from '@katanaview/market/wire/cn/attention'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'

export const keyNewsSpec = (provider: string): DatasetSpec =>
  describeDataset(CN_KEY_NEWS, {
    // 同两路的定时（60 秒）。
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider,
      official: false,
      note: 'Market news and the latest company announcements, merged into events; same as cn.news and cn.announcements',
    },
  })

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function newsItems(rows: readonly DatasetRow[], source: string): AshareNewsItem[] {
  return rows.flatMap((row) => {
    const time = num(row.time)
    const id = text(row.id)
    if (time === null || !id) return []
    const symbols = text(row.symbols)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    return [
      {
        id,
        time,
        title: text(row.title),
        summary: text(row.summary),
        flagged: row.important === true,
        symbols,
        source,
      },
    ]
  })
}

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

/** 两路的取数结果 → 一张表。两路都失败时抛快讯那一路的错。 */
export function keyNewsTable(news: Way, announcements: Way): DatasetTable {
  if (news.status === 'rejected' && announcements.status === 'rejected') throw news.reason
  const ok = [news, announcements].flatMap((way) => (way.status === 'fulfilled' ? [way.value] : []))
  const newsSource = news.status === 'fulfilled' ? `news:${news.value.source.provider}` : null
  const announcementSource =
    announcements.status === 'fulfilled' ? `announcements:${announcements.value.source.provider}` : null
  const names = new Map<string, string>()
  if (announcements.status === 'fulfilled')
    for (const row of announcements.value.rows) {
      const symbol = text(row.symbol)
      if (symbol.includes('.') && text(row.name)) names.set(symbol, text(row.name))
    }
  const items = [
    ...(newsSource && news.status === 'fulfilled' ? newsItems(news.value.rows, newsSource) : []),
    ...(announcementSource && announcements.status === 'fulfilled'
      ? announcementItems(announcements.value.rows, announcementSource)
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
  const missing =
    news.status === 'rejected'
      ? `Market news unavailable: ${errorText(news.reason)}`
      : announcements.status === 'rejected'
        ? `Announcements unavailable: ${errorText(announcements.reason)}`
        : null
  const incomplete = [missing, ...ok.map((table) => table.source.incomplete ?? null)].filter(Boolean).join('; ')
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

export function createKeyNews(ways: { news: () => Promise<DatasetTable>; announcements: () => Promise<DatasetTable> }) {
  return {
    async query(): Promise<DatasetTable> {
      const [news, announcements] = await Promise.allSettled([ways.news(), ways.announcements()])
      return keyNewsTable(news, announcements)
    },
  }
}
