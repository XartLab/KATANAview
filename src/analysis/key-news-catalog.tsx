// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { KeyNewsView, type KeyNewsFilters, type NewsSource, type SymbolFact } from './adapters/KeyNewsView'
import { eventsOf, filterNews, sourcesOf, splitTop } from './key-news-model'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 重点资讯件（KeyNews）的目录登记：news 是 cn.keyNews，mine 绑面板的 /mine（自选与持仓），params 绑 /params（来源、只看重点、只看自选）。
// 关键字搜索只在件里，不存进设置。品种名字先用公告带的公司名，再按数据源的品种目录补。

const VALUE = DynamicValueSchema

const KeyNewsApi = {
  name: 'KeyNews',
  schema: z
    .object({
      news: VALUE,
      mine: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []

/** 品种的名字：按各自数据源的品种目录取；连接变了（env 换了）重取。 */
function useSymbolNames(env: AnalysisEnv, symbols: readonly string[]): ReadonlyMap<string, string> {
  const key = [...new Set(symbols)].sort().join(',')
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map())
  useEffect(() => {
    const bySource = new Map<string, { source: NonNullable<ReturnType<AnalysisEnv['source']>>; refs: string[] }>()
    for (const ref of key ? key.split(',') : []) {
      const source = env.source(ref)
      if (!source) continue
      const entry = bySource.get(source.id) ?? { source, refs: [] }
      entry.refs.push(ref)
      bySource.set(source.id, entry)
    }
    let live = true
    for (const { source, refs } of bySource.values())
      source
        .directory()
        .then(({ instruments }) => {
          if (!live) return
          const wanted = new Set(refs)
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
    return () => {
      live = false
    }
  }, [env, key])
  return names
}

export function createKeyNewsComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(KeyNewsApi, ({ props }) => {
      const { t } = useLingui()
      const display = useDisplayZone()
      const [text, setText] = useState('')
      const news = tableData(props.news)
      const zone = datasetZone(display, news.exchangeZone)
      const raw = props.news as { availableAt?: unknown; asOf?: unknown; source?: { incomplete?: unknown } } | null
      // 「现在」用取表的时刻（不在渲染里取时间）。
      const now = num(raw?.availableAt) ?? num(raw?.asOf) ?? Math.max(0, ...news.rows.map((row) => num(row.time) ?? 0))
      const incomplete = typeof raw?.source?.incomplete === 'string' ? raw.source.incomplete : ''
      const partial = incomplete.startsWith('Announcements unavailable')
        ? ('announcements' as const)
        : incomplete.startsWith('Market news unavailable')
          ? ('news' as const)
          : null
      const mineValue = props.mine as { watchlist?: unknown; holdings?: unknown } | null | undefined
      const watchlist = strings(mineValue?.watchlist)
      const holdings = strings(mineValue?.holdings)
      const mineKey = `${watchlist.join(',')}|${holdings.join(',')}`
      const events = useMemo(
        () => eventsOf(news.rows, { watchlist, holdings }),
        // 行按引用变；mine 按内容比（每次渲染是新数组）。
        // oxlint-disable-next-line react-hooks/exhaustive-deps
        [news.rows, mineKey],
      )
      const providerName = (provider: string): string =>
        provider === 'eastmoney'
          ? t`东方财富`
          : provider === 'cninfo'
            ? t`巨潮资讯`
            : provider === 'sim'
              ? t`模拟`
              : provider
      const sources: NewsSource[] = sourcesOf(events).map((id) => {
        const [kind, provider = ''] = id.split(':')
        const what = kind === 'announcements' ? t`公告` : t`快讯`
        return { id, label: provider ? `${providerName(provider)}${what}` : what }
      })
      const announcedNames = useMemo(() => {
        const map = new Map<string, string>()
        for (const event of events)
          event.symbols.forEach((symbol, index) => {
            if (event.names[index]) map.set(symbol, event.names[index])
          })
        return map
      }, [events])
      const shownSymbols = useMemo(() => [...new Set(events.flatMap((event) => event.symbols))], [events])
      const looked = useSymbolNames(env, shownSymbols)
      const facts = useMemo(() => {
        const merged = new Map<string, SymbolFact>()
        for (const symbol of shownSymbols) {
          merged.set(symbol, { name: looked.get(symbol) ?? announcedNames.get(symbol) })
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
            now={now}
            reason={news.reason}
            partial={partial}
            stale={news.stale}
            onSymbol={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
