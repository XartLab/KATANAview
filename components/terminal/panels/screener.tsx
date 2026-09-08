'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { DataTable, type ColumnDef } from '../primitives'
import { fmtPct, fmtPrice, fmtVolume, mulberry32, type Quote } from '@/lib/market-data'
import { isLivePolling } from '@/lib/live-source'
import {
  applyScreenerStrategies,
  buildScreenerRows,
  filterScreenerRows,
  SCREENER_STRATEGIES,
  sortScreenerRows,
  type ScreenerFilterKey,
  type ScreenerRow,
  type ScreenerSortKey,
  type ScreenerStrategyKey,
  type ScreenerStrategyMode,
} from '@/lib/market-breadth'

import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

const FILTERS: { key: ScreenerFilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'gainers', label: '上涨' },
  { key: 'losers', label: '下跌' },
  { key: 'oversold', label: '超卖' },
  { key: 'overbought', label: '超买' },
]

const SORTS: { key: ScreenerSortKey; label: string }[] = [
  { key: 'pct', label: '涨跌幅' },
  { key: 'volume', label: '成交量' },
  { key: 'price', label: '现价' },
  { key: 'symbol', label: '代码' },
]

// 全市场轮询节奏：≥5s 一次，配合 /api/amarket 自身 2s 缓存，避免 ~3MB 响应被面板高频重复拉取。
const ALL_MARKET_POLL_MS = 5000

type AMarketStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE'

type AmarketResponse = {
  quotes: Quote[]
  source: string
  status: AMarketStatus
  fetchedAt: number | null
  error?: string | null
}

/** fixture 兜底路径（非实盘态）沿用原先的确定性伪随机指标，仅供演示，不冒充真数据。 */
export type ScreenerFixtureMetrics = {
  pct: number
  pe: number
  rsi: number
  signal: '买入' | '卖出' | '持有'
}

function fixtureMetricsFor(q: Quote): ScreenerFixtureMetrics {
  const rand = mulberry32(q.symbol.length * 31 + q.price * 7)
  const pct = (rand() - 0.5) * 6
  const pe = +(10 + rand() * 30).toFixed(1)
  const rsi = Math.round(20 + rand() * 60)
  const signal: ScreenerFixtureMetrics['signal'] = rsi < 35 ? '买入' : rsi > 68 ? '卖出' : '持有'
  return { pct, pe, rsi, signal }
}

export function ScreenerPanel({
  quotes,
  onSelect,
  onClose,
}: {
  quotes: Quote[]
  onSelect: (s: string) => void
  onClose?: () => void
}) {
  const [filter, setFilter] = useState<ScreenerFilterKey>('all')
  const [sortKey, setSortKey] = useState<ScreenerSortKey>('pct')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [strategies, setStrategies] = useState<ScreenerStrategyKey[]>([])
  const [strategyMode, setStrategyMode] = useState<ScreenerStrategyMode>('and')

  // 实盘态：全市场快照（~5200 只），非实盘：null → 渲染路径明确标注 SYNTHETIC FIXTURE
  const [allQuotes, setAllQuotes] = useState<Quote[] | null>(null)
  const [live, setLive] = useState(false)
  const [polling, setPolling] = useState(false)
  const [status, setStatus] = useState<AMarketStatus>('UNAVAILABLE')
  const [source, setSource] = useState('tdx')
  const [error, setError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState<number | null>(null)
  // wasLiveRef 只给"开关检测"用（判断要不要清空/要不要立即触发首拉），不参与拉取节奏本身——
  // 拉取节奏完全由下面的自驱动 setTimeout 链条决定，避免依赖某个 state 闭包（此前的 bug 根因：
  // gate setInterval 里读到的 allQuotes 永远是挂载时刻的快照，导致 1s 门禁形同虚设，
  // 和 5s 回退定时器并发导致对 /api/amarket 的请求风暴）。
  const wasLiveRef = useRef(false)
  const inFlightRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    let fetchTimer: NodeJS.Timeout | undefined

    async function pollOnce() {
      if (inFlightRef.current) return
      inFlightRef.current = true
      try {
        const res = await fetch('/api/amarket', { cache: 'no-store' })
        const data = (await res.json()) as AmarketResponse
        if (!res.ok) throw new Error(data.error ?? `amarket ${res.status}`)
        if (cancelled) return
        setAllQuotes(data.quotes)
        setFetchedAt(data.fetchedAt ?? null)
        setSource(data.source)
        setStatus(data.status)
        setError(data.error ?? null)
        setLive(true)
      } catch (e) {
        if (cancelled) return
        setStatus('UNAVAILABLE')
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        inFlightRef.current = false
        if (!cancelled) fetchTimer = setTimeout(pollOnce, ALL_MARKET_POLL_MS)
      }
    }

    const gate = setInterval(() => {
      const nowLive = isLivePolling()
      if (nowLive && !wasLiveRef.current) {
        wasLiveRef.current = true
        setPolling(true)
        setStatus('UNAVAILABLE')
        setError(null)
        clearTimeout(fetchTimer)
        void pollOnce()
      } else if (!nowLive && wasLiveRef.current) {
        wasLiveRef.current = false
        setPolling(false)
        setLive(false)
        setAllQuotes(null)
        setStatus('UNAVAILABLE')
        setError(null)
        clearTimeout(fetchTimer)
        fetchTimer = undefined
      }
    }, 1000)

    if (isLivePolling()) {
      wasLiveRef.current = true
      queueMicrotask(() => setPolling(true))
      void pollOnce()
    }

    return () => {
      cancelled = true
      clearInterval(gate)
      clearTimeout(fetchTimer)
    }
  }, [])

  const isLiveMode = polling && live && allQuotes !== null
  const showingLiveUnavailable = polling && !isLiveMode
  const sourceLabel = source.toUpperCase()
  const sourceStatusLabel = polling ? `${sourceLabel} · ${status}` : 'SYNTHETIC FIXTURE'
  const sourceStatusTitle = error
    ? `${sourceLabel} · ${status} · ${error}`
    : fetchedAt
      ? `${sourceLabel} · 数据时间 ${new Date(fetchedAt).toLocaleTimeString('zh-CN')}`
      : '非实盘态仅展示确定性演示数据'
  const sourceQuotes = useMemo(
    () => isLiveMode ? allQuotes ?? [] : polling ? [] : quotes,
    [allQuotes, isLiveMode, polling, quotes],
  )

  const rows = useMemo(() => {
    if (isLiveMode) {
      const built = buildScreenerRows(sourceQuotes)
      const strategyFiltered = applyScreenerStrategies(built, strategies, strategyMode)
      const filtered = filterScreenerRows(strategyFiltered, filter)
      return sortScreenerRows(filtered, sortKey, sortDir)
    }
    // fixture 路径：保留原确定性伪随机指标展示（RSI/市盈率/信号），非实盘不冒充真数据
    return sourceQuotes
      .map((q) => ({ q, m: fixtureMetricsFor(q) }))
      .filter(({ m }) => {
        if (filter === 'gainers') return m.pct > 0
        if (filter === 'losers') return m.pct < 0
        if (filter === 'oversold') return m.rsi < 35
        if (filter === 'overbought') return m.rsi > 68
        return true
      })
      .sort((a, b) => b.m.pct - a.m.pct)
  }, [sourceQuotes, filter, sortKey, sortDir, isLiveMode, strategies, strategyMode])

  const countHint = isLiveMode
    ? `全市场 ${sourceQuotes.length} 只 · ${rows.length} 命中`
    : polling
      ? '全市场数据不可用'
      : `${rows.length} / ${sourceQuotes.length}`

  // live 模式列：代码 + 现价 + 涨跌% + 成交量 + 换手率 + RSI
  // fixture 模式列：代码 + 现价 + 涨跌% + 市盈率 + RSI + 信号
  // 列定义随 isLiveMode 切换；保留迁移前 `value-up`/`value-down` 着色（D-004 转发主题变量），
  // 不动 cell 内的 className 体系。DataTable 数值列由 `meta.numeric: true` 标记，
  // 触发右对齐 + tabular-nums。
  const liveColumns = useMemo<ColumnDef<ScreenerRow>[]>(
    () => [
      {
        id: 'symbol',
        header: '代码',
        cell: (info) => {
          const row = info.row.original
          return (
            <>
              <span className="cell-symbol md-typescale-label-large">{row.q.symbol}</span>
              <span className="cell-name md-typescale-body-small">{row.q.name}</span>
            </>
          )
        },
      },
      { id: 'price', header: '现价', meta: { numeric: true },
        cell: (info) => <span className="md-typescale-body-medium">{fmtPrice(info.row.original.q.price)}</span> },
      { id: 'pct', header: '涨跌%', meta: { numeric: true },
        cell: (info) => {
          const pct = info.row.original.pct
          return (
            <span className={`md-typescale-body-medium ${pct >= 0 ? 'value-up' : 'value-down'}`}>
              {fmtPct(pct)}
            </span>
          )
        },
      },
      { id: 'volume', header: '成交量', meta: { numeric: true },
        cell: (info) => <span className="md-typescale-body-small">{fmtVolume(info.row.original.q.volume)}</span> },
      { id: 'turnover', header: '换手率', meta: { numeric: true },
        cell: (info) => {
          const t = info.row.original.turnover
          return <span className="md-typescale-body-small">{t === null ? '—' : `${t}%`}</span>
        },
      },
      { id: 'rsi', header: 'RSI', meta: { numeric: true },
        cell: (info) => {
          const r = info.row.original.rsi
          return <span className="md-typescale-body-small">{r === null ? '—' : r}</span>
        },
      },
    ],
    [],
  )

  const fixtureColumns = useMemo<ColumnDef<{ q: Quote; m: ScreenerFixtureMetrics }>[]>(
    () => [
      {
        id: 'symbol',
        header: '代码',
        cell: (info) => (
          <span className="cell-symbol md-typescale-label-large">{info.row.original.q.symbol}</span>
        ),
      },
      { id: 'price', header: '现价', meta: { numeric: true },
        cell: (info) => <span className="md-typescale-body-medium">{fmtPrice(info.row.original.q.price)}</span> },
      { id: 'pct', header: '涨跌%', meta: { numeric: true },
        cell: (info) => {
          const m = info.row.original.m
          return (
            <span className={`md-typescale-body-medium ${m.pct >= 0 ? 'value-up' : 'value-down'}`}>
              {fmtPct(m.pct)}
            </span>
          )
        },
      },
      { id: 'pe', header: '市盈率', meta: { numeric: true },
        cell: (info) => <span className="md-typescale-body-small">{info.row.original.m.pe}</span> },
      { id: 'rsi', header: 'RSI', meta: { numeric: true },
        cell: (info) => {
          const r = info.row.original.m.rsi
          return (
            <span className={`md-typescale-body-small ${r < 35 ? 'value-up' : r > 68 ? 'value-down' : ''}`}>
              {r}
            </span>
          )
        },
      },
      { id: 'signal', header: '信号', meta: { numeric: true },
        cell: (info) => {
          const s = info.row.original.m.signal
          return (
            <span
              className={`signal-badge signal-${
                s === '买入' ? 'buy' : s === '卖出' ? 'sell' : 'hold'
              }`}
            >
              {s}
            </span>
          )
        },
      },
    ],
    [],
  )

  return (
    <PanelShell
      icon="filter_alt"
      title="筛选器 SCR"
      hint={countHint}
      onClose={onClose}
      bodyClassName="screener-body"
      headerExtra={
        <span
          className={`live-badge md-typescale-label-small${status !== 'LIVE' || !polling ? ' is-stale' : ''}`}
          title={sourceStatusTitle}
          role="status"
          aria-label={`数据源 ${sourceStatusLabel}`}
        >
          {sourceStatusLabel}
        </span>
      }
    >
      <div className="screener-filters no-drag">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${filter === f.key ? 'chip-active' : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
        {isLiveMode && (
          <span className="screener-sort-group" aria-label="策略组合">
            <span className="md-typescale-label-medium">策略</span>
            {SCREENER_STRATEGIES.map((strategy) => {
              const selected = strategies.includes(strategy.key)
              return (
                <button
                  key={strategy.key}
                  type="button"
                  title={strategy.description}
                  aria-pressed={selected}
                  className={`chip-btn md-typescale-label-medium ${selected ? 'chip-active' : ''}`}
                  onClick={() =>
                    setStrategies((current) =>
                      selected ? current.filter((key) => key !== strategy.key) : [...current, strategy.key],
                    )
                  }
                >
                  {strategy.label}
                </button>
              )
            })}
            {strategies.length > 1 ? (
              <button
                type="button"
                className="chip-btn md-typescale-label-medium"
                aria-label="切换策略组合关系"
                onClick={() => setStrategyMode((mode) => (mode === 'and' ? 'or' : 'and'))}
              >
                {strategyMode.toUpperCase()}
              </button>
            ) : null}
          </span>
        )}
        {isLiveMode && (
          <span className="screener-sort-group">
            {SORTS.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`chip-btn md-typescale-label-medium ${sortKey === s.key ? 'chip-active' : ''}`}
                onClick={() => {
                  if (sortKey === s.key) {
                    setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
                  } else {
                    setSortKey(s.key)
                    setSortDir('desc')
                  }
                }}
              >
                {s.label}
                {sortKey === s.key ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
              </button>
            ))}
          </span>
        )}
      </div>
      <div className="screener-scroll">
        {error && !showingLiveUnavailable && (
          <div className="status-message" role="status">
            SOURCE {sourceLabel} · STATUS {status} · ERROR {error}
          </div>
        )}
        {showingLiveUnavailable ? (
          <div className="status-message" role="status">
            SOURCE {sourceLabel} · STATUS UNAVAILABLE
            {error ? ` · ERROR ${error}` : ' · ERROR 未收到全市场快照'}
          </div>
        ) : isLiveMode ? (
          <DataTable<ScreenerRow>
            columns={liveColumns}
            rows={rows as ScreenerRow[]}
            dense
            caption="全市场扫描结果（实盘）"
            emptyLabel="该筛选条件下暂无命中"
            onRowActivate={(row) => onSelect(row.q.symbol)}
          />
        ) : (
          <DataTable<{ q: Quote; m: ScreenerFixtureMetrics }>
            columns={fixtureColumns}
            rows={rows as { q: Quote; m: ScreenerFixtureMetrics }[]}
            dense
            caption="扫描结果（演示数据）"
            emptyLabel="该筛选条件下暂无命中"
            onRowActivate={(row) => onSelect(row.q.symbol)}
          />
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SCREENER_SPEC: PanelSpec<'screener'> = {
  type: 'screener',
  component: ScreenerPanel,
  meta: {
    label: '筛选器',
    icon: 'filter_alt',
    w: 6,
    h: 10,
    minW: 4,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['SCR'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
