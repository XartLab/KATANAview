'use client'

// 市场扫描面板：TSP 市场快照的消费端。
// 数据经 lib/data-management-client.ts 的唯一客户端边界 + /api/data-management 代理，
// 面板层不自己 fetch 上游、不回落 fixture。
//
// 维度说明（按上游实际能力，不在前端伪造）：
// - 概念：市场快照（个股行）× 概念成分（个股 → 所属概念）两个 TSP 读的连接，均为真实上游数据；
// - 个股：市场快照原样切面；
// - 板块（行业）：TSP 的市场快照不含行业字段，本仓客户端边界也没有行业成分读，
//   因此该维度显式 empty 并说明原因——不用代码段规则或概念标签冒充行业分类。

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import { fmtPct } from '@/lib/market-data'
import {
  isAShareInstrumentCode,
  type TspConceptRecord,
  type TspMarketSnapshotRow,
} from '@/lib/tsp-market-flow'
import type { TspResult } from '@/lib/tsp-envelope'
import { PanelShell } from '../panel-shell'
import {
  TspNotApplicableState,
  TspSourceLine,
  TspStateNotice,
  TspStatusBadge,
  tspStatusLabel,
  type TspView,
} from './tsp-panel-state'
import type { PanelSpec } from '@/lib/panel-spec'

type Dimension = 'concept' | 'industry' | 'stock'
type Direction = 'up' | 'down'

const DIMENSIONS: { key: Dimension; label: string }[] = [
  { key: 'concept', label: '概念' },
  { key: 'industry', label: '板块' },
  { key: 'stock', label: '个股' },
]

const MAX_SCAN_ROWS = 12

const INDUSTRY_UNAVAILABLE = 'TSP 市场快照不含行业字段，本面板不用代码段或概念标签冒充板块分类'

type ScanRow = {
  key: string
  label: string
  detail: string
  changePct: number
  amount: number
}

function fmtAmount(value: number): string {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(2)} 亿`
  if (value >= 10_000) return `${(value / 10_000).toFixed(0)} 万`
  return value.toFixed(0)
}

/** 两个读的信封合成一个展示态：任一错误即错误，丢弃数相加，获取时间取较早的一份。 */
function combineViews(views: TspView[]): TspView {
  const source = views.map((view) => view.source).join(' + ')
  const dropped = views.reduce((sum, view) => sum + view.dropped, 0)
  const failed = views.find((view) => view.status === 'error')
  if (failed !== undefined) {
    return { status: 'error', fetchedAt: null, source, dropped, error: failed.error }
  }
  const fetchedAt = views.reduce<number | null>(
    (oldest, view) =>
      view.fetchedAt === null ? oldest : oldest === null ? view.fetchedAt : Math.min(oldest, view.fetchedAt),
    null,
  )
  const warnings = views.flatMap((view) => (view.warning === undefined ? [] : [view.warning]))
  if (dropped > 0) return { status: 'partial', fetchedAt, source, dropped, warning: warnings.join('；') }
  return { status: 'ok', fetchedAt, source, dropped }
}

function stockRows(snapshot: TspResult<TspMarketSnapshotRow>): ScanRow[] {
  return snapshot.records.map((row) => ({
    key: row.symbol,
    label: row.name,
    detail: row.symbol,
    changePct: row.changePct,
    amount: row.amount ?? 0,
  }))
}

function conceptRows(
  snapshot: TspResult<TspMarketSnapshotRow>,
  concepts: TspResult<TspConceptRecord>,
): ScanRow[] {
  const bySymbol = new Map(snapshot.records.map((row) => [row.symbol, row]))
  const groups = new Map<string, { members: number; changeSum: number; amount: number }>()
  for (const record of concepts.records) {
    const row = bySymbol.get(record.symbol)
    if (row === undefined) continue
    for (const concept of record.concepts) {
      const group = groups.get(concept) ?? { members: 0, changeSum: 0, amount: 0 }
      group.members += 1
      group.changeSum += row.changePct
      group.amount += row.amount ?? 0
      groups.set(concept, group)
    }
  }
  return [...groups.entries()].map(([concept, group]) => ({
    key: concept,
    label: concept,
    detail: `${group.members} 只成分`,
    changePct: group.changeSum / group.members,
    amount: group.amount,
  }))
}

export function MarketScanPanel({
  symbol,
  onClose,
}: {
  /** 当前主组交易品种；A 股门控的输入。 */
  symbol: string
  onClose?: () => void
}) {
  const [dimension, setDimension] = useState<Dimension>('concept')
  const [direction, setDirection] = useState<Direction>('up')
  const [snapshot, setSnapshot] = useState<TspResult<TspMarketSnapshotRow> | null>(null)
  const [concepts, setConcepts] = useState<TspResult<TspConceptRecord> | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  // A 股门控：只有沪、深、北交易品种适用本面板；其余显式「不适用」，不读 TSP、不回落 fixture。
  const applicable = isAShareInstrumentCode(symbol)
  const client = useMemo(() => createDataManagementHttpClient({ fetcher: globalThis.fetch.bind(globalThis) }), [])
  // 概念维度要连接概念成分读；其余维度只用快照，不多发一次请求。
  const needsConcepts = dimension === 'concept'
  const loading = applicable && (snapshot === null || (needsConcepts && concepts === null))

  useEffect(() => {
    if (!applicable) return
    let cancelled = false
    void (async () => {
      const result = await client.getMarketSnapshot()
      if (!cancelled) setSnapshot(result)
    })()
    return () => {
      cancelled = true
    }
  }, [applicable, client, retryKey])

  useEffect(() => {
    if (!applicable || !needsConcepts) return
    let cancelled = false
    void (async () => {
      const result = await client.getConcepts()
      if (!cancelled) setConcepts(result)
    })()
    return () => {
      cancelled = true
    }
  }, [applicable, client, needsConcepts, retryKey])

  // sources 按参与的读逐条列出：概念维度连接了两个独立的 TSP 读，各自的来源与获取时间
  // 分开展示才诚实——合并成一个字符串会让使用者看不出哪一路旧、哪一路降级。
  const { view, rows, sources } = useMemo<{ view: TspView | null; rows: ScanRow[]; sources: TspView[] }>(() => {
    if (snapshot === null) return { view: null, rows: [], sources: [] }
    if (dimension === 'industry') {
      // 上游没有行业维度：诚实的空面板，不是错误态，也不是编出来的分组。
      return {
        view: snapshot.status === 'error' ? snapshot : { ...snapshot, status: 'empty', dropped: 0 },
        rows: [],
        sources: [snapshot],
      }
    }
    if (dimension === 'stock') {
      const scanned = stockRows(snapshot)
      return {
        view: scanned.length === 0 && snapshot.status === 'ok' ? { ...snapshot, status: 'empty' } : snapshot,
        rows: scanned,
        sources: [snapshot],
      }
    }
    if (concepts === null) return { view: null, rows: [], sources: [snapshot] }
    const combined = combineViews([snapshot, concepts])
    const scanned = conceptRows(snapshot, concepts)
    return {
      view: scanned.length === 0 && combined.status === 'ok' ? { ...combined, status: 'empty' } : combined,
      rows: scanned,
      sources: [snapshot, concepts],
    }
  }, [concepts, dimension, snapshot])

  const visibleRows = useMemo(
    () =>
      [...rows]
        .sort((a, b) => (direction === 'up' ? b.changePct - a.changePct : a.changePct - b.changePct))
        .slice(0, MAX_SCAN_ROWS),
    [direction, rows],
  )

  const retry = useCallback(() => {
    setSnapshot(null)
    setConcepts(null)
    setRetryKey((key) => key + 1)
  }, [])

  const label = applicable ? tspStatusLabel(view, loading) : '不适用'
  const badge = <TspStatusBadge status={applicable ? view?.status ?? 'error' : 'error'} label={label} />
  const showRows = view !== null && (view.status === 'ok' || view.status === 'partial') && visibleRows.length > 0

  if (!applicable) {
    return (
      <PanelShell
        icon="bolt"
        title="市场扫描"
        hint="TSP · A 股市场快照"
        onClose={onClose}
        density="dense"
        bodyClassName="market-scan-body"
        headerExtra={badge}
      >
        <TspNotApplicableState symbol={symbol} scope="A 股市场快照" />
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="bolt"
      title="市场扫描"
      hint={`${visibleRows.length} 个结果`}
      onClose={onClose}
      density="dense"
      bodyClassName="market-scan-body"
      headerExtra={badge}
    >
      <div className="market-scan-toolbar no-drag" role="group" aria-label="扫描维度">
        {DIMENSIONS.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={dimension === item.key}
            className={dimension === item.key ? 'is-active' : ''}
            onClick={() => setDimension(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="market-scan-toolbar no-drag" role="group" aria-label="扫描方向">
        <button
          type="button"
          aria-pressed={direction === 'up'}
          className={direction === 'up' ? 'is-active' : ''}
          onClick={() => setDirection('up')}
        >
          领涨
        </button>
        <button
          type="button"
          aria-pressed={direction === 'down'}
          className={direction === 'down' ? 'is-active' : ''}
          onClick={() => setDirection('down')}
        >
          领跌
        </button>
      </div>

      {sources.map((source) => (
        <TspSourceLine key={source.source} view={source} />
      ))}

      <TspStateNotice
        view={view}
        loading={loading}
        label="市场快照"
        emptyHint={dimension === 'industry' ? INDUSTRY_UNAVAILABLE : '当前快照无匹配标的'}
        onRetry={retry}
      />

      {showRows && (
        <div
          className="market-scan-list"
          role="list"
          aria-label={direction === 'up' ? '领涨列表' : '领跌列表'}
        >
          {visibleRows.map((row) => (
            <div className="market-scan-row" key={row.key} role="listitem">
              <span>
                <strong>{row.label}</strong>
                <small>{row.detail}</small>
              </span>
              <span className={row.changePct >= 0 ? 'value-up' : 'value-down'}>{fmtPct(row.changePct * 100)}</span>
              <small>{fmtAmount(row.amount)}</small>
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  )
}

export const MARKET_SCAN_SPEC: PanelSpec<'marketscan'> = {
  type: 'marketscan',
  component: MarketScanPanel,
  meta: {
    label: '市场扫描',
    icon: 'bolt',
    w: 4,
    h: 10,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['SCAN'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
