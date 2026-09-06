'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  isAShareInstrumentCode,
  isTspConceptResult,
  TSP_CONCEPTS_SOURCE,
  type TspConceptRecord,
  type TspConceptResult,
} from '@/lib/tsp-market-flow'
import { PanelShell } from '../panel-shell'
import styles from './concept-membership.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type ConceptEntry = {
  concept: string
  members: TspConceptRecord[]
}

type SortMode = 'count-desc' | 'name-asc' | 'name-desc'
const CONCEPTS_PER_PAGE = 24
const MEMBERS_PER_CONCEPT = 40


const ERROR_RESULT: TspConceptResult = {
  records: [],
  fetchedAt: null,
  source: TSP_CONCEPTS_SOURCE,
  status: 'error',
  dropped: 0,
}

function statusLabel(result: TspConceptResult | null, loading: boolean): string {
  if (loading) return '读取中'
  if (!result) return '未加载'
  if (result.status === 'ok') return '已更新'
  if (result.status === 'empty') return '暂无数据'
  if (result.status === 'partial') return '部分数据'
  return '错误'
}

function formatFetchedAt(value: number | null): string {
  if (value == null) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(value)
}

export function ConceptMembershipPanel({
  symbol,
  onSelect,
  onClose,
}: {
  /** 当前主组交易品种；A 股门控的输入。 */
  symbol: string
  onSelect: (symbol: string) => void
  onClose?: () => void
}) {
  const [result, setResult] = useState<TspConceptResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('count-desc')
  const [page, setPage] = useState(0)
  const [expandedConcepts, setExpandedConcepts] = useState<Set<string>>(() => new Set())
  const [retryKey, setRetryKey] = useState(0)
  // A 股门控：只有沪、深、北交易品种适用本面板；其余显式「不适用」，不读 TSP、不回落 fixture。
  const applicable = isAShareInstrumentCode(symbol)

  useEffect(() => {
    if (!applicable) return
    const controller = new AbortController()
    fetch('/api/data-management?view=tsp-concepts', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json()
        if (!isTspConceptResult(body)) throw new Error('代理返回格式无效')
        setResult(body)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setResult(ERROR_RESULT)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [applicable, retryKey])

  const { conceptEntries, excludedInstruments } = useMemo<{ conceptEntries: ConceptEntry[]; excludedInstruments: number }>(() => {
    const byConcept = new Map<string, TspConceptRecord[]>()
    let excluded = 0
    for (const record of result?.records ?? []) {
      // A 股门控：非沪深北交易品种不当作本面板的研究数据渲染。
      if (!isAShareInstrumentCode(record.symbol)) {
        excluded += 1
        continue
      }
      for (const concept of record.concepts) {
        const members = byConcept.get(concept)
        if (members) members.push(record)
        else byConcept.set(concept, [record])
      }
    }
    return {
      conceptEntries: [...byConcept.entries()].map(([concept, members]) => ({ concept, members })),
      excludedInstruments: excluded,
    }
  }, [result])

  const visibleEntries = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    const filtered = conceptEntries.flatMap((entry) => {
      if (!normalized) return [entry]
      const conceptMatches = entry.concept.toLocaleLowerCase().includes(normalized)
      const members = conceptMatches
        ? entry.members
        : entry.members.filter((member) => `${member.symbol} ${member.name}`.toLocaleLowerCase().includes(normalized))
      return members.length > 0 ? [{ ...entry, members }] : []
    })
    return filtered.sort((a, b) => {
      if (sortMode === 'name-asc') return a.concept.localeCompare(b.concept, 'zh-CN')
      if (sortMode === 'name-desc') return b.concept.localeCompare(a.concept, 'zh-CN')
      return b.members.length - a.members.length || a.concept.localeCompare(b.concept, 'zh-CN')
    })
  }, [conceptEntries, query, sortMode])
  const pageCount = Math.max(1, Math.ceil(visibleEntries.length / CONCEPTS_PER_PAGE))
  const currentPage = Math.min(page, pageCount - 1)
  const pageEntries = visibleEntries.slice(currentPage * CONCEPTS_PER_PAGE, (currentPage + 1) * CONCEPTS_PER_PAGE)

  const currentResult = result ?? ERROR_RESULT
  const label = applicable ? statusLabel(result, loading) : '不适用'

  // 非 A 股交易品种：只渲染显式「不适用」，不展示工具栏、来源行或任何数据。
  if (!applicable) {
    return (
      <PanelShell
        icon="account_tree"
        title="概念成分"
        hint="TSP · 低频研究"
        onClose={onClose}
        bodyClassName={styles.body}
        headerExtra={<span className={`${styles.statusBadge} ${styles['status-error']}`}>{label}</span>}
      >
        <div className={styles.state} role="status">
          <strong>不适用于当前交易品种</strong>
          <span>
            {symbol.trim() || '—'} 不属于 A 股（沪、深、北）；本面板只读 TSP 的 A 股研究数据，未显示本地 fixture。
          </span>
        </div>
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="account_tree"
      title="概念成分"
      hint="TSP · 低频研究"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={<span className={`${styles.statusBadge} ${styles[`status-${currentResult.status}`]}`}>{label}</span>}
    >
      <div className={`${styles.toolbar} no-drag`}>
        <label className={styles.search}>
          <span className="sr-only">搜索概念名称或成员代码</span>
          <md-icon aria-hidden="true">search</md-icon>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(0)
            }}
            placeholder="搜索概念或成员代码"
            aria-label="搜索概念名称或成员代码"
          />
        </label>
        <label className={styles.sort}>
          <span>排序</span>
          <select
            value={sortMode}
            onChange={(event) => {
              setSortMode(event.target.value as SortMode)
              setPage(0)
            }}
            aria-label="概念排序方式"
          >
            <option value="count-desc">成员数</option>
            <option value="name-asc">名称 A-Z</option>
            <option value="name-desc">名称 Z-A</option>
          </select>
        </label>
      </div>

      <div className={styles.sourceLine}>
        <span>{currentResult.source}</span>
        <span>更新于 {formatFetchedAt(currentResult.fetchedAt)}</span>
      </div>

      {loading && <div className={styles.state}>正在读取 TSP 概念成分数据…</div>}
      {!loading && currentResult.status === 'error' && (
        <div className={styles.state} role="alert">
          <strong>概念成分数据暂不可用</strong>
          <span>未显示本地 fixture，数据源恢复后可重新读取。</span>
          <button type="button" className="md-button md-button-tonal" onClick={() => {
            setLoading(true)
            setResult(null)
            setExpandedConcepts(new Set())
            setRetryKey((key) => key + 1)
          }}>
            重试
          </button>
        </div>
      )}
      {!loading && currentResult.status === 'empty' && <div className={styles.state}>暂无概念成分数据</div>}
      {!loading && currentResult.status === 'partial' && (
        <div className={styles.warning} role="status">
          {currentResult.warning ?? '部分记录无效，已丢弃非法记录'}
        </div>
      )}
      {!loading && excludedInstruments > 0 && (
        <div className={styles.warning} role="status">
          已排除 {excludedInstruments} 个非 A 股交易品种：本面板只适用于沪、深、北交易场所。
        </div>
      )}
      {!loading && currentResult.status !== 'error' && currentResult.status !== 'empty' && visibleEntries.length === 0 && (
        <div className={styles.state}>没有匹配的概念成分</div>
      )}
      {!loading && currentResult.status !== 'error' && currentResult.status !== 'empty' && visibleEntries.length > 0 && (
        <>
          <div className={styles.list}>
          {pageEntries.map((entry) => {
            const expanded = expandedConcepts.has(entry.concept)
            const members = expanded ? entry.members : entry.members.slice(0, MEMBERS_PER_CONCEPT)
            return (
              <section key={entry.concept} className={styles.concept}>
                <div className={styles.conceptHeader}>
                  <h3>{entry.concept}</h3>
                  <div className={styles.headerActions}>
                    <span className="signal-badge">{entry.members.length} 个成员</span>
                    <button
                      type="button"
                      className={styles.expandButton}
                      aria-expanded={expanded}
                      onClick={() => {
                        setExpandedConcepts((current) => {
                          const next = new Set(current)
                          if (expanded) next.delete(entry.concept)
                          else next.add(entry.concept)
                          return next
                        })
                      }}
                    >
                      {expanded ? '收起' : '展开全部'}
                    </button>
                  </div>
                </div>
                <div className={styles.members}>
                  {members.map((member) => (
                    <button
                      type="button"
                      className={styles.member}
                      key={`${entry.concept}-${member.symbol}`}
                      onClick={() => onSelect(member.symbol)}
                      title={`切换主组至 ${member.symbol}`}
                    >
                      <span className="cell-symbol">{member.symbol}</span>
                      <span className="cell-name">{member.name}</span>
                    </button>
                  ))}
                  {!expanded && entry.members.length > MEMBERS_PER_CONCEPT && (
                    <span className={styles.memberOverflow}>
                      还有 {entry.members.length - MEMBERS_PER_CONCEPT} 个成员，请展开查看
                    </span>
                  )}
                </div>
              </section>
            )
          })}
          </div>
        <div className={`${styles.pagination} no-drag`} aria-label="概念分页">
          <span>
            第 {currentPage + 1} / {pageCount} 页 · 共 {visibleEntries.length} 个概念
          </span>
          <button type="button" disabled={currentPage === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>
            上一页
          </button>
          <button type="button" disabled={currentPage >= pageCount - 1} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}>
            下一页
          </button>
        </div>
        </>
      )}
    </PanelShell>
  )
}

export const CONCEPT_MEMBERSHIP_SPEC: PanelSpec<'concepts'> = {
  type: 'concepts',
  component: ConceptMembershipPanel,
  meta: {
    label: '概念成分',
    icon: 'account_tree',
    w: 5,
    h: 11,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['CONCEPTS', 'CONCEPT', 'CPT'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
