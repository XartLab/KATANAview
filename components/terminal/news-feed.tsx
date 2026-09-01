'use client'

import { useEffect, useMemo, useState } from 'react'
import type { NewsItem, Timeframe } from '@/lib/market-data'
import { PanelShell } from './panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import {
  filterAlternativeObservations,
  type AlternativeDataStore,
} from './alternative-data-context'
import type { AlternativeDataHorizon, EventObservation } from '@/types/alternative-data'

export type NewsAnalysisEvent = {
  id: string
  headline?: string
  title: string
  source?: string
  time?: string
  category?: string
  impact: { direction: 'bullish' | 'bearish' | 'neutral'; score: number; rationale: string }
  candleIndex: number
}

export function eventDirectionLabel(direction: NewsAnalysisEvent['impact']['direction']): string {
  if (direction === 'bullish') return '看多'
  if (direction === 'bearish') return '看空'
  return '中性'
}

export function newsMarkerLeftPercent(candleIndex: number, candleCount: number): number {
  const denominator = Math.max(1, candleCount - 1)
  return Math.min(100, Math.max(0, (candleIndex / denominator) * 100))
}

export function newsMarkerStyle(event: Pick<NewsAnalysisEvent, 'candleIndex'>, candleCount: number): { left: string; top: string } {
  return { left: `${newsMarkerLeftPercent(event.candleIndex, candleCount)}%`, top: '8px' }
}

const TIMEFRAMES: readonly Timeframe[] = ['1D', '5D', '1M', '1Y']
const HORIZONS: readonly AlternativeDataHorizon[] = ['T+1', 'T+3', 'T+5']
const QUALITY_LABEL: Record<string, string> = {
  complete: 'complete 完整',
  partial: 'partial 部分',
  stale: 'stale 陈旧',
  unavailable: 'unavailable 不可用',
}

function observationTitle(item: EventObservation): string {
  return item.headline ?? `${item.category} · ${item.id}`
}
function eventScoreLabel(item: EventObservation): string {
  return `${item.impact >= 0 ? '+' : ''}${item.impact.toFixed(2)}`
}

export function NewsFeed({
  news: _news,
  onClose,
  symbol,
  alternativeData,
}: {
  news: NewsItem[]
  onClose?: () => void
  symbol: string
  alternativeData?: AlternativeDataStore
}) {
  const [range, setRange] = useState<Timeframe>('1D')
  const [query, setQuery] = useState('')
  const [direction, setDirection] = useState<'all' | 'bullish' | 'bearish' | 'neutral'>('all')
  const [category, setCategory] = useState('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [snapshotId, setSnapshotId] = useState('')
  const [snapshotMessage, setSnapshotMessage] = useState('')
  const resource = alternativeData?.get(symbol, range) ?? { status: 'idle' as const }
  const slice = resource.slice

  useEffect(() => {
    alternativeData?.request(symbol, range)
  }, [alternativeData, range, symbol])
  useEffect(() => {
    if (!snapshotId && alternativeData?.latestSnapshotId) setSnapshotId(alternativeData.latestSnapshotId)
  }, [alternativeData?.latestSnapshotId, snapshotId])

  const observations = useMemo(
    () => filterAlternativeObservations(slice?.observations ?? [], { query, direction, category }),
    [category, direction, query, slice],
  )
  const categories = useMemo(
    () => [...new Set((slice?.observations ?? []).map((item) => item.category))].sort(),
    [slice],
  )
  const selected = slice?.observations.find((item) => item.id === selectedId) ?? observations[0] ?? null
  const selectedReturns = selected ? slice?.eventReturns.find((item) => item.eventId === selected.id) : undefined

  useEffect(() => {
    const onSelected = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id
      if (id && slice?.observations.some((item) => item.id === id)) setSelectedId(id)
    }
    window.addEventListener('news-event-selected', onSelected)
    return () => window.removeEventListener('news-event-selected', onSelected)
  }, [slice])

  useEffect(() => {
    if (!selected || !slice) return
    if (selectedId !== selected.id) setSelectedId(selected.id)
  }, [selected, selectedId, slice])

  function selectEvent(item: EventObservation) {
    setSelectedId(item.id)
    window.dispatchEvent(new CustomEvent('news-event-selected', { detail: { id: item.id } }))
  }

  async function saveSnapshot() {
    if (!slice || !alternativeData) return
    try {
      const id = await alternativeData.saveSnapshot(slice)
      setSnapshotId(id)
      setSnapshotMessage(`已保存只读分析快照：${id}`)
    } catch (error) {
      setSnapshotMessage(error instanceof Error ? error.message : '快照保存失败')
    }
  }

  async function restoreSnapshot() {
    if (!alternativeData || !snapshotId.trim()) return
    try {
      const restored = await alternativeData.restoreSnapshot(snapshotId)
      setRange(restored.plan.timeframe)
      setSelectedId(restored.observations[0]?.id ?? null)
      setSnapshotMessage(`已恢复只读快照：${restored.provenance.resultHash}`)
    } catch (error) {
      setSnapshotMessage(error instanceof Error ? error.message : '快照恢复失败')
    }
  }

  const qualityText = slice ? QUALITY_LABEL[slice.quality.status] ?? slice.quality.status : ''
  const sourceText = slice?.provenance.sourceMode ?? 'FIXTURE PLAYBACK'
  const state = resource.status

  return (
    <PanelShell icon="newspaper" title="资讯 NEWS" hint="事件标记 · 影响分析" onClose={onClose} bodyClassName="news-scroll">
      <div className="news-intelligence-toolbar" role="toolbar" aria-label="新闻分析工具">
        <div className="news-range-tabs" aria-label="新闻分析区间">
          {TIMEFRAMES.map((value) => (
            <button key={value} type="button" className={range === value ? 'active' : ''} aria-pressed={range === value} onClick={() => setRange(value)}>{value}</button>
          ))}
        </div>
        <span className="source-badge" title="数据来源，不代表实时行情">{sourceText}</span>
        {slice && <span className={`alternative-quality quality-${slice.quality.status}`} title={`质量：${qualityText}`}>{qualityText}</span>}
      </div>

      <div className="news-filter-row" role="search" aria-label="新闻筛选">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索标题、类别或来源" aria-label="搜索标题、类别或来源" />
        <select value={direction} onChange={(event) => setDirection(event.target.value as typeof direction)} aria-label="筛选情绪">
          <option value="all">全部情绪</option><option value="bullish">看多</option><option value="bearish">看空</option><option value="neutral">中性</option>
        </select>
        <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="筛选类别">
          <option value="all">全部类别</option>{categories.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </div>

      <div className="news-snapshot-tools" aria-label="分析快照（只读）">
        <button type="button" onClick={saveSnapshot} disabled={!slice || !alternativeData}>保存分析快照</button>
        <input value={snapshotId} onChange={(event) => setSnapshotId(event.target.value)} placeholder="snapshot id" aria-label="分析快照 ID" />
        <button type="button" onClick={restoreSnapshot} disabled={!snapshotId.trim() || !alternativeData}>恢复</button>
        <span className="news-readonly-note">只读 · 不触交易</span>
      </div>
      {snapshotMessage && <div className="news-snapshot-message" role="status">{snapshotMessage}</div>}

      {state === 'idle' || state === 'loading' ? <div className="news-state" role="status">正在加载分析切片…</div> : null}
      {state === 'error' && <div className="news-state" role="alert">事件切片暂不可用：{resource.error}</div>}
      {state === 'ready' && slice && slice.observations.length === 0 && <div className="news-state" role="status">所选区间暂无可解释事件。</div>}
      {state === 'ready' && slice && (
        <>
          <div className="news-quality-detail" aria-label="新闻数据质量">
            <span>状态 {qualityText}</span>
            <span>事件 {slice.quality.missing.length} 缺失 · {slice.quality.late.length} 延迟 · {slice.quality.duplicate.length} 重复 · {slice.quality.revised.length} 修订 · {slice.quality.withdrawn.length} 撤回</span>
            <span>provenance {slice.provenance.provider} · {slice.provenance.dataVersion}</span>
          </div>
          <div className="news-event-markers" aria-label="K线新闻事件标记" role="list">
            {observations.map((item) => (
              <button key={item.id} type="button" className={`news-event-marker ${item.direction}`} aria-label={`${observationTitle(item)}，${eventDirectionLabel(item.direction)}`} aria-pressed={selected?.id === item.id} onClick={() => selectEvent(item)}>
                {item.direction === 'bullish' ? '▲' : item.direction === 'bearish' ? '▼' : '•'} <small>{item.category}</small>
              </button>
            ))}
          </div>
          {selected && (
            <section className="news-impact-detail" aria-label="新闻影响解释" aria-live="polite">
              <strong>{observationTitle(selected)}</strong>
              <div>{eventDirectionLabel(selected.direction)} · 影响分数 {eventScoreLabel(selected)}</div>
              <p>{selected.source.provider} · {new Date(selected.eventTime).toLocaleString('zh-CN', { timeZone: 'UTC' })} UTC</p>
              <div className="news-event-study" aria-label="事件研究收益">
                <b>事件研究</b>
                <span>事件前 {selectedReturns?.preEventReturnPct == null ? '—' : `${selectedReturns.preEventReturnPct.toFixed(2)}%`}</span>
                {HORIZONS.map((horizon) => {
                  const result = selectedReturns?.horizons.find((item) => item.horizon === horizon)
                  return <span key={horizon}>{horizon} {result?.status === 'available' && result.returnPct != null ? `${result.returnPct.toFixed(2)}%` : '不可用'}</span>
                })}
              </div>
            </section>
          )}
          <md-divider />
          <md-list className="news-list" aria-label="新闻列表">
            {observations.map((item) => (
              <div key={item.id}>
                <md-list-item type="button" className="news-item" aria-label={observationTitle(item)} onClick={() => selectEvent(item)}>
                  <div slot="headline" className="news-headline">{observationTitle(item)}</div>
                  <div slot="supporting-text" className="news-meta"><span className={`news-sentiment sentiment-${item.direction}`}>{eventDirectionLabel(item.direction)}</span><span className="news-tag">{item.category}</span><span>{item.source.provider} · {new Date(item.eventTime).toLocaleTimeString('zh-CN', { timeZone: 'UTC' })} UTC</span></div>
                </md-list-item>
              </div>
            ))}
          </md-list>
        </>
      )}
    </PanelShell>
  )
}

export const NEWS_FEED_SPEC: PanelSpec<'news'> = { type: 'news', component: NewsFeed, meta: { label: '资讯', icon: 'newspaper', w: 4, h: 9, minW: 2, minH: 6, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } }, commands: ['NEWS'], quoteBound: false, multiInstance: false, settings: [] }
