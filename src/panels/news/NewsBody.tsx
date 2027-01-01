// SPDX-License-Identifier: AGPL-3.0-only
import { NewsFeed, type NewsFacet, type NewsFilter, type NewsItem } from '@katana-ui/react/blocks'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { useLingui } from '@lingui/react/macro'
import { useContext, useEffect, useEffectEvent, useState } from 'react'
import { Button } from '../../ui/Button'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { PanelHostContext } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import { useNewsMeta } from '../kit/news/use-news-meta'
import { directionLabel } from '../kit/news/news-data'
import type { PanelContext, SettingValue } from '../kit/types'
import { NewsReaderPane } from './NewsReaderPane'
import { setLoadedNews } from './news-loaded'
import { KEYWORD_LIMITS, feedParamsOf, filtersOf, itemOf, keywordProblem, symbolRef } from './news-model'
import { useNewsFeed } from './use-news-feed'

// 新闻面板（#2189 第 4 节）：数据只来自新闻包的 news.feed（本机服务的数据集），面板只是宿主里的画法。
// 列表用 KatanaUI 的 NewsFeed（外部筛选：筛选条件全部交给服务，前端不再筛一遍）；排序只按时间，新的在上，不做重要新闻置顶。
// 筛选条件存在面板设置里，经 ctx.dispatch（panelAction）改。关键词的输入停顿 SEARCH_DELAY 毫秒再交给服务。

/**
 * 关键词输入停顿多久再取数（毫秒）：待定，没有实测；只是不让每敲一个字就打一次服务。
 * 取值同面板里其他输入停顿（editor/EditorBody.tsx 的 CHECK_DELAY 也是 400），一个字一个字打字的停顿通常不到这个数；
 * 实测见 #2436（打字的停顿分布、服务一次查询的耗时）。
 */
const SEARCH_DELAY = 400
/** 「现在」多久更新一次（毫秒）：相对时间（「3 分钟前」）按它算，一分钟够精确。 */
const NOW_MS = 30_000

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i])

export function NewsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = useContext(PanelHostContext)
  const labels = useNewsLabels()
  const filters = filtersOf(ctx.settings)
  const linked = ctx.instance.symbol
  const data = useNewsFeed(feedParamsOf(filters, linked))
  const meta = useNewsMeta()
  const [draft, setDraft] = useState(filters.query)
  const [now, setNow] = useState(() => Date.now())
  const set = (key: string, value: SettingValue) => ctx.dispatch({ type: 'set', key, value })

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_MS)
    return () => clearInterval(timer)
  }, [])
  const commitQuery = useEffectEvent((value: string) => ctx.dispatch({ type: 'set', key: 'query', value }))
  // 超过运行器的上限就不交给服务（它会拒掉整个请求，面板变成「新闻取不到」），在列表上面写明上限。
  const queryProblem = keywordProblem(draft)
  const { words, word, total } = KEYWORD_LIMITS
  useEffect(() => {
    if (draft === filters.query || queryProblem !== null) return
    const timer = setTimeout(() => commitQuery(draft), SEARCH_DELAY)
    return () => clearTimeout(timer)
  }, [draft, filters.query, queryProblem])
  const rows = data.status === 'ready' ? data.rows : null
  useEffect(() => {
    setLoadedNews(ctx.instance.id, rows)
    return () => setLoadedNews(ctx.instance.id, null)
  }, [ctx.instance.id, rows])

  if (data.status === 'no-provider')
    return (
      <PanelState title={t`没有新闻数据源：装新闻包并起新闻服务`}>
        <p>{t`新闻来自新闻包提供的数据集 news.feed；装上新闻包、启动新闻服务后这里就有了`}</p>
      </PanelState>
    )
  if (data.status === 'error')
    return (
      <PanelState title={t`新闻取不到`}>
        <p>{data.reason}</p>
      </PanelState>
    )

  const loadedRows = data.status === 'ready' ? data.rows : []
  const byKey = new Map(loadedRows.map((row) => [row.key, row] as const))
  const items = loadedRows.map(itemOf)

  // 分面的选项：来源、题材、标的来自已载入的行，影响类型来自 news.meta；已选的值一直留着（不然筛着筛着选项自己没了）。
  const unique = (values: readonly string[], keep: readonly string[]) => [...new Set([...keep, ...values])]
  const sources = new Map<string, string>()
  for (const row of loadedRows) sources.set(row.sourceId || row.source, row.source || row.sourceId)
  for (const id of filters.sources) if (!sources.has(id)) sources.set(id, id)
  const categories = unique(
    loadedRows.flatMap((row) => (row.category === null ? [] : [row.category])),
    filters.categories,
  )
  const tagging = meta.tagging !== false
  // 没配标注模型：影响类型、方向两个分面不拿掉，留着并写明「没有标注」、没有可选的值（规格第 4 节要置灰；NewsFacet 还没有 disabled，
  // 先这样，顶上另有一行说明）。
  const facets: NewsFacet[] = [
    {
      key: 'impact',
      label: tagging ? t`影响类型` : t`影响类型（没有标注）`,
      shown: true,
      options: tagging
        ? unique(
            [...meta.impacts, ...loadedRows.flatMap((row) => (row.impact ? [row.impact] : []))],
            filters.impact,
          ).map((value) => ({ value, label: value }))
        : [],
    },
    {
      key: 'direction',
      label: tagging
        ? t({ message: '方向', context: '新闻方向' })
        : t({ message: '方向（没有标注）', context: '新闻方向' }),
      shown: true,
      options: tagging
        ? (['positive', 'negative', 'neutral'] as const).map((value) => ({ value, label: directionLabel(value) }))
        : [],
    },
    {
      key: 'theme',
      label: t`题材`,
      options: unique(
        loadedRows.flatMap((row) => row.themes ?? []),
        filters.themes,
      ).map((value) => ({
        value,
        label: value,
      })),
    },
    {
      key: 'symbol',
      label: t`标的`,
      options: unique([...(linked ? [linked] : []), ...loadedRows.flatMap((row) => row.symbols)], filters.symbols).map(
        (value) => ({ value, label: parseSymbolRef(value).code }),
      ),
    },
  ]
  const filter: NewsFilter = {
    channel: '',
    sources: filters.sources,
    query: draft,
    categories: filters.categories,
    facets: {
      impact: [...filters.impact],
      direction: [...filters.direction],
      theme: [...filters.themes],
      symbol: [...filters.symbols],
    },
  }
  const onFilterChange = (next: NewsFilter) => {
    if (!sameList(next.sources, filters.sources)) set('sources', [...next.sources])
    if (!sameList(next.categories ?? [], filters.categories)) set('categories', [...(next.categories ?? [])])
    const picked = (key: string) => next.facets?.[key] ?? []
    if (!sameList(picked('impact'), filters.impact)) set('impact', [...picked('impact')])
    if (!sameList(picked('direction'), filters.direction)) set('direction', [...picked('direction')])
    if (!sameList(picked('theme'), filters.themes)) set('themes', [...picked('theme')])
    if (!sameList(picked('symbol'), filters.symbols)) set('symbols', [...picked('symbol')])
    if (next.query !== draft) setDraft(next.query)
  }

  const ready = data.status === 'ready' ? data : null
  const endState = !ready
    ? undefined
    : typeof ready.paging === 'object'
      ? { error: ready.paging.error, retry: ready.retry }
      : ready.paging === 'loading'
        ? ('loading' as const)
        : ready.more
          ? ('more' as const)
          : ('end' as const)

  return (
    <div className="kc-news-panel">
      {queryProblem !== null && (
        <p className="kc-news-note" role="alert">
          {t`关键词最多 ${words} 个词、每个词最长 ${word} 个字、整串最长 ${total} 个字，超了不搜`}
        </p>
      )}
      {meta.tagging === false && <p className="kc-news-note">{t`新闻服务没配标注模型：影响类型、方向不能筛`}</p>}
      {ready?.gap && (
        <p className="kc-news-note" role="status">
          {t`中间有一段没取全`} ·{' '}
          <Button variant="link" size="sm" onClick={ready.reload}>
            {t`重新载入`}
          </Button>
        </p>
      )}
      <NewsFeed
        items={items}
        loading={data.status === 'loading'}
        channels={[]}
        sources={[...sources].map(([value, label]) => ({ value, label }))}
        categories={categories.map((value) => ({ value, label: value }))}
        facets={facets}
        className="kc-news-feed"
        symbolStyle="chips"
        now={now}
        filtering="external"
        filter={filter}
        onFilterChange={onFilterChange}
        onEndReached={ready?.loadMore}
        endState={endState}
        onSymbolSelect={(symbol, item: NewsItem) => {
          const row = byKey.get(item.id)
          const ref = row ? symbolRef(row, symbol.code) : null
          if (ref) openSymbolOnChart(ctx, host, ref)
        }}
        reader={(item, { close }) => {
          const row = byKey.get(item.id)
          return row ? (
            <NewsReaderPane row={row} onClose={close} onSymbol={(ref) => openSymbolOnChart(ctx, host, ref)} />
          ) : null
        }}
        labels={{
          ...labels,
          end: {
            loadingMore: t`正在取更早的新闻…`,
            endReached: ready?.capped ? t`已载入 1 万条；更早的请加筛选` : t`到底了`,
            retry: t`重试`,
          },
        }}
      />
    </div>
  )
}

export function useNewsLabels() {
  const { t } = useLingui()
  const zone = useDisplayZone()
  return {
    all: t`全部`,
    feed: t`新闻`,
    channels: t`频道`,
    sources: t`来源`,
    clearSources: t`清除来源`,
    categories: t`分类`,
    clearCategories: t`全部分类`,
    search: t`搜索标题`,
    layout: t`排法`,
    layoutList: t`列表`,
    layoutCard: t`卡片`,
    pause: t`暂停`,
    resume: t`继续`,
    newItems: (n: number) => t`${n} 条新消息`,
    ago: (seconds: number) => agoText(seconds, t),
    absolute: (time: number) => formatDateTime(time, zone),
    important: t`重要`,
    facets: { group: t`过滤`, add: t`添加过滤`, reset: t`重置`, remove: t`移除`, none: t`无` },
    empty: t`没有符合条件的新闻`,
    sourceCount: (n: number) => t`${n} 源`,
    alsoFrom: (names: readonly string[]) => t`另见：${names.join(', ')}`,
  }
}

/** 相对时间：几秒、几分钟、几小时、几天前。 */
function agoText(seconds: number, t: ReturnType<typeof useLingui>['t']): string {
  if (seconds < 60) return t`刚刚`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t`${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t`${hours} 小时前`
  const days = Math.floor(hours / 24)
  return t`${days} 天前`
}
