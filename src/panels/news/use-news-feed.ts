// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { fetchNewsPage, type NewsPage, type NewsRow } from '../kit/news-data'
import { useNewsProvider } from '../kit/use-news-provider'
import { GAP_MAX_PAGES, NEWS_MAX_ROWS, mergeRows, needsBridge } from './news-model'

// 新闻面板的数据（#2189 第 4 节）：首屏取第一页（limit=200）、滚到底按游标取下一页、数据集每 60 s（清单的 refresh）重取第一页并按 key 合进已有的行、
// 重取的第一页接不上手上的行就顺着游标补缺口（最多 10 页）。最多攒 1 万行，到了上限写明，不悄悄丢。

export type NewsFeedData =
  | { status: 'loading' }
  /** 没有连接提供 news.feed：没装新闻包，或者没起新闻服务。 */
  | { status: 'no-provider' }
  | { status: 'error'; reason: string }
  | {
      status: 'ready'
      rows: readonly NewsRow[]
      /** 服务还有更旧的没取。 */
      more: boolean
      /** 正在取下一页；或取失败的原因（点重试再取）。 */
      paging: 'idle' | 'loading' | { error: string }
      /** 攒满了 1 万行。 */
      capped: boolean
      /** 刷新时中间漏了一段，补了 10 页还没接上。 */
      gap: boolean
      loadMore: () => void
      retry: () => void
      reload: () => void
    }

type Loaded = {
  key: string
  rows: NewsRow[]
  cursor: string | null
  more: boolean
  paging: 'idle' | 'loading' | { error: string }
  capped: boolean
  gap: boolean
  error: string | null
}

const reasonOf = (error: unknown): string => {
  const text = (error as { reason?: { text?: unknown } } | null)?.reason?.text
  if (typeof text === 'string' && text) return text
  return error instanceof Error && error.message ? error.message : t`取数失败，服务没有说原因`
}

/** 取失败后多久重试（毫秒）：同热门榜的 RETRY_MS（watchlist/use-hot-data.ts）。 */
const RETRY_MS = 30_000

export function useNewsFeed(params: Record<string, string>): NewsFeedData {
  const provider = useNewsProvider('news.feed')
  const source = provider?.source ?? null
  const key = `${source}|${JSON.stringify(params)}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // 重载：数字变了就整个重取（「重新载入」）。
  const [epoch, setEpoch] = useState(0)
  const currentProvider = useEffectEvent(() => provider)
  // 最新的已载入状态与这一轮的取消信号：刷新要拿手上的行判断缺口，翻页要用同一份信号（key 变了一起取消）。
  const latest = useRef<Loaded | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    latest.current = loaded
  })

  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    abort.current = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let first = true
    const load = async () => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      try {
        let page = await fetchNewsPage(current.query, params, controller.signal)
        if (controller.signal.aborted) return
        let rows: NewsRow[] = page.rows
        let cursor = page.cursor
        let gap = false
        let more = page.more
        const known = first || latest.current?.key !== key ? [] : latest.current.rows
        if (!first && needsBridge(known, page.rows, page.more)) {
          // 补缺口：顺着游标往下翻，翻到和手上的行接上为止，最多 10 页
          let pages = 1
          let bridged = false
          let all: NewsRow[] = page.rows
          while (page.cursor !== null && pages < GAP_MAX_PAGES) {
            page = await fetchNewsPage(current.query, { ...params, cursor: page.cursor }, controller.signal)
            if (controller.signal.aborted) return
            pages++
            all = [...all, ...page.rows]
            if (!needsBridge(known, page.rows, page.more)) {
              bridged = true
              break
            }
          }
          rows = all
          gap = !bridged
        }
        setLoaded((old) => {
          const same = old?.key === key
          const merged = same ? mergeRows(old.rows, rows) : mergeRows([], rows)
          const capped = merged.length >= NEWS_MAX_ROWS
          return {
            key,
            rows: capped ? merged.slice(0, NEWS_MAX_ROWS) : merged,
            // 游标属于最旧的那一页：刷新只管最新的一页，不动尾巴上的游标（首次载入或没有尾巴时才取这一页的）
            cursor: same && old.rows.length > 0 && !first ? old.cursor : cursor,
            more: same && old.rows.length > 0 && !first ? old.more : more,
            paging: same ? old.paging : 'idle',
            capped: same ? old.capped || capped : capped,
            gap,
            error: null,
          }
        })
        first = false
        if (seconds !== null) timer = setTimeout(load, seconds * 1000)
      } catch (error) {
        if (controller.signal.aborted) return
        const reason = reasonOf(error)
        setLoaded((old) =>
          old?.key === key && old.rows.length > 0
            ? { ...old, error: reason }
            : { key, rows: [], cursor: null, more: false, paging: 'idle', capped: false, gap: false, error: reason },
        )
        timer = setTimeout(load, seconds === null ? RETRY_MS : Math.max(seconds * 1000, RETRY_MS))
      }
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // params 已在 key 里；epoch 变了整个重取
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key, epoch])

  const loadMore = useCallback(() => {
    // 取下一页期间 paging 是 loading，同一页不会被要两次
    const current = currentProvider()
    const old = latest.current
    const signal = abort.current?.signal
    if (
      !current ||
      !signal ||
      old?.key !== key ||
      old.paging === 'loading' ||
      !old.more ||
      old.capped ||
      old.cursor === null
    )
      return
    setLoaded({ ...old, paging: 'loading' })
    fetchNewsPage(current.query, { ...params, cursor: old.cursor }, signal).then(
      (page: NewsPage) => {
        if (signal.aborted) return
        setLoaded((now) => {
          if (now?.key !== key) return now
          const merged = mergeRows(now.rows, page.rows)
          const capped = merged.length >= NEWS_MAX_ROWS
          return {
            ...now,
            rows: capped ? merged.slice(0, NEWS_MAX_ROWS) : merged,
            cursor: page.cursor,
            more: page.more && !capped,
            paging: 'idle',
            capped,
          }
        })
      },
      (error: unknown) => {
        if (signal.aborted) return
        setLoaded((now) => (now?.key === key ? { ...now, paging: { error: reasonOf(error) } } : now))
      },
    )
    // params 已在 key 里
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  if (!provider) return { status: 'no-provider' }
  if (loaded?.key !== key) return { status: 'loading' }
  if (loaded.error !== null && loaded.rows.length === 0) return { status: 'error', reason: loaded.error }
  return {
    status: 'ready',
    rows: loaded.rows,
    more: loaded.more,
    paging: loaded.paging,
    capped: loaded.capped,
    gap: loaded.gap,
    loadMore,
    retry: loadMore,
    reload: () => setEpoch((value) => value + 1),
  }
}
