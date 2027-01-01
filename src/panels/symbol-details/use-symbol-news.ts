// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useEffect, useEffectEvent, useState } from 'react'
import { usePanelRefresh } from '../../connections/service/use-refresh-settings'
import { fetchNewsPage, newsMarketOf, type NewsRow } from '../kit/news/news-data'
import { useNewsProvider } from '../kit/news/use-news-provider'

// 品种详情「新闻」一节的数据（#2189 第 8 节）：news.feed 带 { symbol, limit: 5 }，按数据集清单的刷新间隔重取。
// 5 条照 TradingView 品种页的新闻区（2026-11-10 读，见 SymbolDetailsBody 头注），也是 #2273 第 2 条的建议。

export const SYMBOL_NEWS_LIMIT = 5

export type SymbolNews =
  | { status: 'no-market' }
  | { status: 'no-provider' }
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  | { status: 'ready'; rows: readonly NewsRow[] }

type Loaded = {
  key: string
  result: { status: 'error'; reason: string } | { status: 'ready'; rows: readonly NewsRow[] }
}

const reasonOf = (error: unknown): string => {
  const text = (error as { reason?: { text?: unknown } } | null)?.reason?.text
  if (typeof text === 'string' && text) return text
  return error instanceof Error && error.message ? error.message : t`取数失败，服务没有说原因`
}

/**
 * 场所不在新闻服务的市场里（模拟行情这类，newsMarketOf 认不得）的品种不取：服务按标的筛不出它，问了也是空的；
 * OKX 传基础币关键词查加密市场新闻，图表上的新闻标记仍不画（use-news-marks.ts）。
 */
export function useSymbolNews(symbol: string, query?: string): SymbolNews {
  const provider = useNewsProvider('news.feed')
  const auto = usePanelRefresh('details')
  const covered = !!query || newsMarketOf(symbol) !== null
  const source = covered ? (provider?.source ?? null) : null
  const key = `${source}|${symbol}|${query ?? ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const currentProvider = useEffectEvent(() => provider)
  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      fetchNewsPage(
        current.query,
        { ...(query ? { q: query, market: 'crypto' } : { symbol }), limit: SYMBOL_NEWS_LIMIT },
        controller.signal,
      )
        .then((page) => {
          if (controller.signal.aborted) return
          setLoaded({ key, result: { status: 'ready', rows: page.rows.slice(0, SYMBOL_NEWS_LIMIT) } })
          if (seconds !== null && auto) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLoaded({ key, result: { status: 'error', reason: reasonOf(error) } })
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // key 已含 source 与 symbol；auto 变了重排定时
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [query, key, auto])
  if (!covered) return { status: 'no-market' }
  if (!source) return { status: 'no-provider' }
  return loaded?.key === key ? loaded.result : { status: 'loading' }
}
