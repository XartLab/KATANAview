// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { filterNews, keyNews, splitTop, type MineSymbols, type NewsItem } from '@katanaview/market/cn-key-news'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { KeyNewsView, type KeyNewsFilters, type NewsSource, type SymbolFact } from './adapters/KeyNewsView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData, type TableData, type TableRow } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 重点资讯件（KeyNews，#2712，复盘吧 Z33）的目录登记：news 是 cn.news（快讯），announcements 是 cn.announcements（公告，可不给）；
// mine 绑面板的 /mine（自选列表与持仓的品种，AnalysisBody 给），params 绑 /params（sources 来源、keyOnly、mineOnly），筛选改了整个写回去（渲染器给 setParams）。
// 关键字搜索只在件里（不存进设置：每敲一个字存一次档不值）。点品种写进联动组。
// 品种的名字与今日涨跌从它的数据源取（目录与实时行情），取不到写代码、不写涨跌。
// 属性不写说明，也不进给 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）：只给内置工具用。

const VALUE = DynamicValueSchema

const KeyNewsApi = {
  name: 'KeyNews',
  schema: z
    .object({
      news: VALUE,
      announcements: VALUE.optional(),
      mine: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []

/** 取到的表的来源（服务给的 provider，如 eastmoney、cninfo、sim）；没有是 null。 */
const providerOf = (table: unknown): string | null => {
  const source = (table as { source?: { provider?: unknown } } | null)?.source
  return typeof source?.provider === 'string' && source.provider ? source.provider : null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function newsItems(rows: readonly TableRow[], source: string): NewsItem[] {
  return rows.flatMap((row) => {
    const time = num(row.time)
    const id = plainText(row.id)
    if (time === null || !id) return []
    return [
      {
        id,
        time,
        title: plainText(row.title),
        summary: plainText(row.summary),
        flagged: row.important === true,
        symbols: plainText(row.symbols)
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        source,
      },
    ]
  })
}

/** 公告：没有正文（公司名在品种上写，搜索也按它找）；symbol 认不出交易所的（B 股、基金）是上游的 6 位代码原文，不当品种。 */
function announcementItems(rows: readonly TableRow[], source: string): NewsItem[] {
  return rows.flatMap((row) => {
    const time = num(row.time)
    const id = plainText(row.id)
    if (time === null || !id) return []
    const symbol = plainText(row.symbol)
    return [
      {
        id,
        time,
        title: plainText(row.title),
        summary: '',
        flagged: false,
        symbols: symbol.includes('.') ? [symbol] : [],
        source,
      },
    ]
  })
}

/**
 * 两路的状况：一路没取到、另一路有数时写一行原因（partial），不挡着有的那一路；
 * 两路各自的停更（定时重取失败、表还是上一次的，#2717 评审）分开交给界面，照 StaleNote 写停在几点、为什么。
 */
export function twoWays(news: TableData, announcements: TableData | null) {
  const partial =
    announcements?.reason && news.rows.length > 0
      ? { missing: 'announcements' as const, reason: announcements.reason }
      : news.reason && (announcements?.rows.length ?? 0) > 0
        ? { missing: 'news' as const, reason: news.reason }
        : null
  return { partial, stale: { news: news.stale, announcements: announcements?.stale ?? null } }
}

/** 品种的名字（目录）与今日涨跌（实时行情，%）：按各自的数据源取；连接变了（env 换了）重取。 */
function useSymbolFacts(env: AnalysisEnv, symbols: readonly string[]): ReadonlyMap<string, SymbolFact> {
  const key = [...new Set(symbols)].sort().join(',')
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [changes, setChanges] = useState<ReadonlyMap<string, number>>(() => new Map())
  useEffect(() => {
    const refs = key ? key.split(',') : []
    const bySource = new Map<string, { source: NonNullable<ReturnType<AnalysisEnv['source']>>; refs: string[] }>()
    for (const ref of refs) {
      const source = env.source(ref)
      if (!source) continue
      const entry = bySource.get(source.id) ?? { source, refs: [] }
      entry.refs.push(ref)
      bySource.set(source.id, entry)
    }
    let live = true
    const stops: (() => void)[] = []
    for (const { source, refs: list } of bySource.values()) {
      source
        .directory()
        .then(({ instruments }) => {
          if (!live) return
          const wanted = new Set(list)
          const found = instruments.filter((item) => wanted.has(item.ref) && item.name)
          if (found.length === 0) return
          setNames((current) => {
            const next = new Map(current)
            for (const item of found) next.set(item.ref, item.name!)
            return next
          })
        })
        // 目录取不到（服务没给目录）就只写代码。
        .catch(() => undefined)
      stops.push(
        source.subscribeQuotes(list, (quotes) => {
          if (!live) return
          setChanges((current) => {
            const next = new Map(current)
            for (const [ref, quote] of quotes)
              if (Number.isFinite(quote.changePercent)) next.set(ref, quote.changePercent)
            return next
          })
        }),
      )
    }
    return () => {
      live = false
      for (const stop of stops) stop()
    }
  }, [env, key])
  return useMemo(() => {
    const facts = new Map<string, SymbolFact>()
    for (const ref of key ? key.split(',') : [])
      facts.set(ref, { name: names.get(ref), change: changes.has(ref) ? changes.get(ref)! : null })
    return facts
  }, [key, names, changes])
}

export function createKeyNewsComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(KeyNewsApi, ({ props }) => {
      const { t } = useLingui()
      const display = useDisplayZone()
      const [text, setText] = useState('')
      const news = tableData(props.news)
      const announcements = props.announcements === undefined ? null : tableData(props.announcements)
      const zone = datasetZone(display, news.exchangeZone)
      const providerName = (provider: string): string =>
        provider === 'eastmoney'
          ? t`东方财富`
          : provider === 'cninfo'
            ? t`巨潮资讯`
            : provider === 'sim'
              ? t`模拟`
              : provider
      // 取到了表就列（表上没写来源 provider 的，来源名只写「快讯」「公告」）；没取到的那一路不列进来源。
      const newsProvider = props.news === undefined || news.reason ? null : (providerOf(props.news) ?? '')
      const announcementProvider =
        !announcements || announcements.reason ? null : (providerOf(props.announcements) ?? '')
      const sourceLabel = (provider: string, kind: 'news' | 'announcements') => {
        const what = kind === 'news' ? t`快讯` : t`公告`
        return provider ? `${providerName(provider)}${what}` : what
      }
      const sources: NewsSource[] = []
      if (newsProvider !== null) sources.push({ id: `news:${newsProvider}`, label: sourceLabel(newsProvider, 'news') })
      if (announcementProvider !== null)
        sources.push({
          id: `announcements:${announcementProvider}`,
          label: sourceLabel(announcementProvider, 'announcements'),
        })
      const mineValue = props.mine as { watchlist?: unknown; holdings?: unknown } | null | undefined
      const watchlist = strings(mineValue?.watchlist)
      const holdings = strings(mineValue?.holdings)
      const mineKey = `${watchlist.join(',')}|${holdings.join(',')}`
      const items = useMemo(
        () => [
          ...(newsProvider !== null ? newsItems(news.rows, `news:${newsProvider}`) : []),
          ...(announcementProvider !== null && announcements
            ? announcementItems(announcements.rows, `announcements:${announcementProvider}`)
            : []),
        ],
        // 行是外部数据，按引用变；mine 按内容比（每次渲染是新数组）。
        // oxlint-disable-next-line react-hooks/exhaustive-deps
        [props.news, props.announcements, newsProvider, announcementProvider],
      )
      const events = useMemo(
        () => keyNews(items, { watchlist, holdings } satisfies MineSymbols),
        // oxlint-disable-next-line react-hooks/exhaustive-deps
        [items, mineKey],
      )
      // 公告里带了公司名：搜索与品种名字先用它，目录取到了再以目录为准。
      const announcedNames = useMemo(() => {
        const map = new Map<string, string>()
        for (const row of announcements?.rows ?? []) {
          const symbol = plainText(row.symbol)
          const name = plainText(row.name)
          if (symbol && name) map.set(symbol, name)
        }
        return map
      }, [announcements?.rows])
      const shownSymbols = useMemo(() => [...new Set(events.flatMap((event) => event.symbols))], [events])
      const looked = useSymbolFacts(env, shownSymbols)
      const facts = useMemo(() => {
        const merged = new Map<string, SymbolFact>()
        for (const symbol of shownSymbols) {
          const fact = looked.get(symbol)
          merged.set(symbol, { name: fact?.name ?? announcedNames.get(symbol), change: fact?.change ?? null })
        }
        return merged
      }, [shownSymbols, looked, announcedNames])

      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const filters: KeyNewsFilters = {
        sources: strings(params.sources).filter((id) => sources.some((source) => source.id === id)),
        keyOnly: params.keyOnly === true,
        mineOnly: params.mineOnly === true,
      }
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const onFilters = (next: KeyNewsFilters) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
      }
      const visible = filterNews(events, { ...filters, text }, (symbol) => facts.get(symbol)?.name)
      const { top, more } = splitTop(visible)
      const { partial, stale } = twoWays(news, announcements)
      return (
        <TableLoading pending={props.news === undefined} fetching={env.fetching} onRetry={env.retry}>
          <KeyNewsView
            top={top}
            more={more}
            total={events.length}
            keyTotal={events.filter((event) => event.key).length}
            sources={sources}
            filters={filters}
            onFilters={onFilters}
            text={text}
            onText={setText}
            facts={facts}
            zone={zone}
            reason={news.reason}
            partial={partial}
            stale={stale}
            onSymbol={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
