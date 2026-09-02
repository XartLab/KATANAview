'use client'

/**
 * Visual structure adapted from Hitheshkaranth/OpenTerminalUI, MIT licensed:
 * https://github.com/Hitheshkaranth/OpenTerminalUI
 * KATANAview keeps the treemap interaction but consumes its own quote contract.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPct } from '@/lib/market-data'
import type { Quote } from '@/lib/market-data'
import { generateHeatmap, heatColor, type HeatSector } from '@/lib/terminal-data'
import { isLivePolling } from '@/lib/live-source'
import { computeBreadth } from '@/lib/market-breadth'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

// 全市场轮询节奏：≥5s 一次，配合 /api/amarket 自身 2s 缓存
const ALL_MARKET_POLL_MS = 5000

type AMarketStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE'
type AmarketResponse = {
  quotes: Quote[]
  count: number
  fetchedAt: number
  source: string
  status: AMarketStatus
  error: string | null
}
type HeatmapPeriod = '1d' | '1w' | '1m' | '3m' | 'ytd' | '1y'
type HeatmapGroupBy = 'sector' | 'industry'
type HeatmapSizeBy = 'market_cap' | 'volume' | 'turnover'
type HeatmapLeaf = {
  symbol: string
  name: string
  changePct: number
  value: number
  group: string
}
type HeatmapGroup = {
  name: string
  value: number
  children: HeatmapLeaf[]
}

const PERIOD_OPTIONS: readonly HeatmapPeriod[] = ['1d', '1w', '1m', '3m', 'ytd', '1y']
const SIZE_OPTIONS: readonly { value: HeatmapSizeBy; label: string }[] = [
  { value: 'market_cap', label: '市值' },
  { value: 'volume', label: '成交量' },
  { value: 'turnover', label: '成交额' },
]

function formatCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return Math.round(value).toString()
}

function snapshotChange(quote: Quote): number {
  return quote.prevClose > 0 ? ((quote.price - quote.prevClose) / quote.prevClose) * 100 : 0
}

/** Build treemap groups from the authoritative quote snapshot; no market-cap value is inferred. */
export function buildHeatmapGroups(
  sectors: readonly HeatSector[],
  quotes: readonly Quote[] | null,
  live: boolean,
  sizeBy: HeatmapSizeBy,
  groupBy: HeatmapGroupBy,
): HeatmapGroup[] {
  if (!live || !quotes) {
    if (groupBy === 'industry') return []
    return sectors.map((sector) => ({
      name: sector.name,
      value: sector.tiles.reduce((sum, tile) => sum + tile.weight, 0),
      children: sector.tiles.map((tile) => ({
        symbol: tile.symbol,
        name: tile.name,
        changePct: tile.changePct,
        value: tile.weight,
        group: sector.name,
      })),
    }))
  }

  const groups = new Map<string, HeatmapLeaf[]>()
  for (const quote of quotes) {
    const group = groupBy === 'sector' ? quote.market || '其他' : '行业分类不可用'
    const value = sizeBy === 'turnover' ? quote.amount ?? 0 : quote.volume
    const children = groups.get(group) ?? []
    children.push({
      symbol: quote.symbol,
      name: quote.name,
      changePct: snapshotChange(quote),
      value,
      group,
    })
    groups.set(group, children)
  }
  return [...groups.entries()]
    .map(([name, children]) => ({
      name,
      value: children.reduce((sum, child) => sum + child.value, 0),
      children: children.sort((a, b) => b.value - a.value),
    }))
    .sort((a, b) => b.value - a.value)
}

export function HeatmapPanel({
  onSelect,
  onClose,
}: {
  onSelect: (s: string) => void
  onClose?: () => void
}) {
  const fixtureSectors = useMemo(() => generateHeatmap(), [])
  const [allQuotes, setAllQuotes] = useState<Quote[] | null>(null)
  const [live, setLive] = useState(false)
  const [polling, setPolling] = useState(false)
  const [status, setStatus] = useState<AMarketStatus>('UNAVAILABLE')
  const [source, setSource] = useState('tdx')
  const [error, setError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState<number | null>(null)
  const [period, setPeriod] = useState<HeatmapPeriod>('1d')
  const [groupBy, setGroupBy] = useState<HeatmapGroupBy>('sector')
  const [sizeBy, setSizeBy] = useState<HeatmapSizeBy>('volume')
  const [activeGroupName, setActiveGroupName] = useState<string | null>(null)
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
        setFetchedAt(data.fetchedAt)
        setSource(data.source)
        setStatus(data.status)
        setError(data.error)
        setLive(true)
      } catch (e) {
        if (!cancelled) {
          setStatus('UNAVAILABLE')
          setError(e instanceof Error ? e.message : String(e))
        }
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
  const turnoverUnavailable = isLiveMode && allQuotes!.every((quote) => quote.amount == null)
  const unsupportedReason = showingLiveUnavailable
    ? '未收到全市场快照'
    : groupBy === 'industry'
      ? isLiveMode
        ? '当前行情连接未提供行业分类'
        : '演示快照未提供行业分类'
      : isLiveMode && period !== '1d'
        ? `当前行情连接未提供 ${period.toUpperCase()} 历史变动`
        : isLiveMode && sizeBy === 'market_cap'
          ? '当前行情连接未提供市值字段'
          : isLiveMode && sizeBy === 'turnover' && turnoverUnavailable
            ? '当前行情连接未提供成交额字段'
            : null

  const breadth = useMemo(() => (isLiveMode ? computeBreadth(allQuotes!) : null), [isLiveMode, allQuotes])
  const groups = useMemo(
    () => (unsupportedReason ? [] : buildHeatmapGroups(fixtureSectors, allQuotes, isLiveMode, sizeBy, groupBy)),
    [allQuotes, fixtureSectors, groupBy, isLiveMode, sizeBy, unsupportedReason],
  )
  const activeGroup = groups.find((entry) => entry.name === activeGroupName) ?? null
  const visibleGroups = activeGroup ? [activeGroup] : groups
  const movers = visibleGroups
    .flatMap((group) => group.children)
    .sort((a, b) => b.changePct - a.changePct)
  const totalValue = visibleGroups.reduce((sum, group) => sum + group.value, 0)
  const noDataReason = !unsupportedReason && groups.length === 0
    ? isLiveMode
      ? '行情快照为空'
      : '演示快照没有可展示的成分'
    : null
  const displayReason = unsupportedReason ?? noDataReason

  useEffect(() => {
    if (!activeGroupName || groups.some((group) => group.name === activeGroupName)) return
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) setActiveGroupName(null)
    })
    return () => {
      cancelled = true
    }
  }, [activeGroupName, groups])
  return (
    <PanelShell
      icon="grid_view"
      title="市场热力图 HMAP"
      hint={isLiveMode ? `全市场 ${breadth!.total} 只` : '市场快照 · 涨跌'}
      onClose={onClose}
      bodyClassName="heatmap-body"
      toolbar={
        <div className="heatmap-toolbar" aria-label="热力图筛选">
          <div className="heatmap-control-group">
            <span className="heatmap-control-label">周期</span>
            {PERIOD_OPTIONS.map((value) => (
              <button key={value} type="button" className={`heatmap-control${period === value ? ' is-active' : ''}`} onClick={() => setPeriod(value)}>
                {value.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="heatmap-control-group">
            <span className="heatmap-control-label">分组</span>
            {(['sector', 'industry'] as const).map((value) => (
              <button key={value} type="button" className={`heatmap-control${groupBy === value ? ' is-active' : ''}`} onClick={() => setGroupBy(value)}>
                {value === 'sector' ? '板块' : '行业'}
              </button>
            ))}
          </div>
          <label className="heatmap-size-control">
            <span className="heatmap-control-label">面积</span>
            <select value={sizeBy} onChange={(event) => setSizeBy(event.target.value as HeatmapSizeBy)}>
              {SIZE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
      }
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
      <div className="heatmap-scroll">
        {error && <div className="status-message" role="status">SOURCE {sourceLabel} · STATUS {status} · ERROR {error}</div>}
        {displayReason ? (
          <div className="heatmap-unavailable status-message" role="status">
            SOURCE {sourceLabel} · STATUS UNAVAILABLE · {displayReason}
          </div>
        ) : (
          <>
            {breadth && (
              <div className="heatmap-breadth-card">
                <span className="heatmap-breadth-title">市场宽度</span>
                <span className="value-up">涨 {breadth.advancers}</span>
                <span className="value-down">跌 {breadth.decliners}</span>
                <span>平 {breadth.unchanged}</span>
                <span className="value-up">涨停 {breadth.limitUp}</span>
                <span className="value-down">跌停 {breadth.limitDown}</span>
                <span>均涨跌 {fmtPct(breadth.avgPct)}</span>
              </div>
            )}
            <div className="heatmap-layout">
              <div className="heatmap-treemap" role="list" aria-label="板块热力图">
                <div className="heatmap-breadcrumb">
                  <button type="button" className={!activeGroup ? 'is-active' : ''} onClick={() => setActiveGroupName(null)}>全部</button>
                  {activeGroup && <><span aria-hidden="true">›</span><span className="is-active">{activeGroup.name}</span></>}
                </div>
                {visibleGroups.map((group) => (
                  <section key={group.name} className="heatmap-group" role="listitem">
                    <button type="button" className="heatmap-group-heading no-drag" onClick={() => setActiveGroupName(activeGroup ? null : group.name)}>
                      <span>{group.name}</span><span>{formatCompact(group.value)}</span>
                    </button>
                    <div className="heatmap-group-tiles">
                      {group.children.map((item) => (
                        <button
                          key={item.symbol}
                          type="button"
                          className="heat-tile heatmap-leaf no-drag"
                          style={{ background: heatColor(item.changePct), flexGrow: Math.max(1, item.value) }}
                          onClick={() => onSelect(item.symbol)}
                          title={`${item.name} · ${fmtPct(item.changePct)} · 面积 ${formatCompact(item.value)}`}
                        >
                          <span className="heat-sym md-typescale-label-small">{item.symbol.replace(/\..+$/, '')}</span>
                          <span className="heat-pct md-typescale-label-small">{fmtPct(item.changePct)}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <aside className="heatmap-sidebar" aria-label="热力图摘要">
                <section className="heatmap-side-card">
                  <h3>涨幅靠前</h3>
                  {movers.slice(0, 4).map((item) => (
                    <button key={`up-${item.symbol}`} type="button" onClick={() => onSelect(item.symbol)} className="heatmap-mover no-drag">
                      <span>{item.symbol}</span><strong className={item.changePct >= 0 ? 'value-up' : 'value-down'}>{fmtPct(item.changePct)}</strong>
                    </button>
                  ))}
                </section>
                <section className="heatmap-side-card">
                  <h3>快照</h3>
                  <div><span>成分数</span><strong>{movers.length}</strong></div>
                  <div><span>分组</span><strong>{groupBy === 'sector' ? '板块' : '行业'}</strong></div>
                  <div><span>面积</span><strong>{SIZE_OPTIONS.find((option) => option.value === sizeBy)?.label}</strong></div>
                  <div><span>合计</span><strong>{formatCompact(totalValue)}</strong></div>
                </section>
              </aside>
            </div>
          </>
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const HEATMAP_SPEC: PanelSpec<'heatmap'> = {
  type: 'heatmap',
  component: HeatmapPanel,
  meta: {
    label: '热力图',
    icon: 'grid_view',
    w: 4,
    h: 9,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['HMAP'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
