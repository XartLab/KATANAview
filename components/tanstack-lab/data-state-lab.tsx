'use client'

import { useState } from 'react'
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useQuery } from '@tanstack/react-query'
import { createStore, useSelector } from '@tanstack/react-store'
import { LabErrorBoundary, ProductCard } from './product-card'
import styles from './tanstack-lab.module.css'

export interface QuoteSnapshot {
  source: 'tdx' | 'sina'
  fetchedAt: number
  marketOpen: boolean
  quotes: Array<{ symbol?: string; name?: string; price?: number; last?: number }>
}

export type QuoteLoader = () => Promise<QuoteSnapshot>
function isQuoteSnapshot(value: unknown): value is QuoteSnapshot {
  if (
    !value
    || typeof value !== 'object'
    || !('source' in value)
    || !('fetchedAt' in value)
    || !('marketOpen' in value)
    || !('quotes' in value)
  ) return false

  return (value.source === 'tdx' || value.source === 'sina')
    && typeof value.fetchedAt === 'number'
    && Number.isFinite(value.fetchedAt)
    && typeof value.marketOpen === 'boolean'
    && Array.isArray(value.quotes)
    && value.quotes.length > 0
}

export async function loadLabQuote(): Promise<QuoteSnapshot> {
  const response = await fetch('/api/aquote?symbols=600519.SS', { cache: 'no-store' })
  const body: unknown = await response.json()
  let error = ''
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    error = body.error
  }
  if (!response.ok || error) {
    throw new Error(error || `行情请求失败（${response.status}）`)
  }
  if (!isQuoteSnapshot(body)) {
    throw new Error('行情响应格式无效；未将畸形结果标记为 LIVE')
  }
  return body
}

function QueryCard({ quoteLoader }: { quoteLoader: QuoteLoader }) {
  const query = useQuery({
    queryKey: ['tanstack-lab', 'aquote', '600519.SS'],
    queryFn: quoteLoader,
    retry: false,
    staleTime: 30_000,
  })
  const quote = query.data?.quotes[0]
  const price = quote?.price ?? quote?.last
  const evidence = query.isPending
    ? '正在通过 Query 请求现有同源 /api/aquote。'
    : query.isError
      ? 'Query 已保留真实错误状态，可由用户重试。'
      : `来源 ${query.data.source.toUpperCase()}；${query.isFetching ? '后台刷新' : '缓存可用'}。`

  return (
    <ProductCard
      name="Query"
      maturity="stable"
      status={query.isError ? 'error' : query.isPending ? 'pending' : 'ready'}
      evidence={evidence}
    >
      {query.isPending ? <p className={styles.muted}>加载真实行情…</p> : null}
      {query.isError ? (
        <div className={styles.stack}>
          <p role="alert" className={styles.errorText}>{query.error.message}</p>
          <button className={styles.button} type="button" onClick={() => void query.refetch()}>重试行情</button>
        </div>
      ) : null}
      {query.data ? (
        <div className={styles.row}>
          <span className={styles.output}>{quote?.name || quote?.symbol || '600519.SS'}</span>
          <strong className={styles.value}>{typeof price === 'number' && Number.isFinite(price) ? price.toFixed(2) : '报价字段不可用'}</strong>
          <span className={styles.muted}>{query.data.marketOpen ? '市场开放' : '市场休市'} · {new Date(query.data.fetchedAt).toLocaleTimeString('zh-CN')}</span>
        </div>
      ) : null}
    </ProductCard>
  )
}

function StoreCard() {
  const [store] = useState(() => createStore({ symbol: '600519.SS', taps: 0 }))
  const selection = useSelector(store, (state) => state)

  return (
    <ProductCard
      name="Store"
      maturity="alpha"
      status="ready"
      evidence={`selector 已同步 symbol=${selection.symbol}，交互计数 ${selection.taps}。`}
    >
      <div className={styles.row}>
        <span data-testid="store-symbol" className={styles.value}>{selection.symbol}</span>
        <button
          className={styles.button}
          type="button"
          onClick={() => store.setState((state) => ({
            symbol: state.symbol === '600519.SS' ? '300750.SZ' : '600519.SS',
            taps: state.taps + 1,
          }))}
        >
          切换 selector
        </button>
      </div>
    </ProductCard>
  )
}

interface WatchItem {
  id: number
  symbol: string
  pinned: boolean
}

function DbCard() {
  const [collection] = useState(() => createCollection(
    localOnlyCollectionOptions<WatchItem>({
      id: 'tanstack-lab-watchlist',
      getKey: (item) => item.id,
      initialData: [{ id: 1, symbol: '600519.SS', pinned: false }],
    }),
  ))
  const live = useLiveQuery({
    query: (q) => q.from({ watch: collection }),
  })
  const row = live.data?.[0]

  return (
    <ProductCard
      name="DB"
      maturity="v0"
      status={row ? 'ready' : 'pending'}
      evidence={row ? `live query 已观察本地 collection：${row.symbol} ${row.pinned ? '已固定' : '未固定'}。` : '正在 materialize 本地 collection。'}
    >
      <div className={styles.row}>
        <span data-testid="db-pinned" className={styles.value}>{row?.pinned ? 'PINNED' : 'UNPINNED'}</span>
        <button
          className={styles.button}
          type="button"
          disabled={!row}
          onClick={() => collection.update(1, (draft) => { draft.pinned = !draft.pinned })}
        >
          更新 collection
        </button>
      </div>
    </ProductCard>
  )
}

export function DataStateLab({ quoteLoader = loadLabQuote }: { quoteLoader?: QuoteLoader }) {
  return (
    <div className={styles.grid}>
      <LabErrorBoundary label="Query"><QueryCard quoteLoader={quoteLoader} /></LabErrorBoundary>
      <LabErrorBoundary label="Store"><StoreCard /></LabErrorBoundary>
      <LabErrorBoundary label="DB"><DbCard /></LabErrorBoundary>
    </div>
  )
}
