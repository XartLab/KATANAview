'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPct } from '@/lib/market-data'
import type { Quote } from '@/lib/market-data'
import { generateHeatmap, heatColor } from '@/lib/terminal-data'
import { isLivePolling } from '@/lib/live-source'
import { computeBoardBreadth, computeBreadth, type BoardBreadth } from '@/lib/market-breadth'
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

/** 板块涨跌均值 → 复用 heatColor 的 --term-up/--term-down 强度映射（不新造色相）。 */
function boardHeatStyle(avgPct: number): React.CSSProperties {
  return { background: heatColor(avgPct) }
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
  // wasLiveRef：只做开关翻转检测，不参与拉取节奏（节奏完全由 pollOnce 自身的
  // setTimeout 链条驱动），避免 gate 定时器读到闭包里过期的 state 导致请求风暴
  // （曾经的 bug：1s 门禁里判断 allQuotes===null 永远为 true，与 5s 回退定时器并发重复拉取）。
  const wasLiveRef = useRef(false)
  const inFlightRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    let fetchTimer: ReturnType<typeof setTimeout> | null = null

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
        fetchTimer = null
      }
    }, 1000)

    if (isLivePolling()) {
      wasLiveRef.current = true
      setPolling(true)
      void pollOnce()
    }

    return () => {
      cancelled = true
      clearInterval(gate)
      clearTimeout(fetchTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const breadth = useMemo(() => (isLiveMode ? computeBreadth(allQuotes!) : null), [isLiveMode, allQuotes])
  const boards: BoardBreadth[] = useMemo(
    () => (isLiveMode ? computeBoardBreadth(allQuotes!) : []),
    [isLiveMode, allQuotes],
  )

  return (
    <PanelShell
      icon="grid_view"
      title="市场热力图 HMAP"
      hint={isLiveMode ? `全市场 ${breadth!.total} 只` : polling ? '全市场数据不可用' : '板块 · 涨跌'}
      onClose={onClose}
      bodyClassName="heatmap-body"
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
        ) : isLiveMode && breadth ? (
          <>
            <div className="heat-sector">
              <div className="heat-sector-name md-typescale-label-small">市场宽度（全A股）</div>
              <div className="heat-breadth-summary">
                <span className="heat-breadth-stat value-up md-typescale-label-medium">
                  涨 {breadth.advancers}
                </span>
                <span className="heat-breadth-stat value-down md-typescale-label-medium">
                  跌 {breadth.decliners}
                </span>
                <span className="heat-breadth-stat md-typescale-label-medium">
                  平 {breadth.unchanged}
                </span>
                <span className="heat-breadth-stat value-up md-typescale-label-medium">
                  涨停 {breadth.limitUp}
                </span>
                <span className="heat-breadth-stat value-down md-typescale-label-medium">
                  跌停 {breadth.limitDown}
                </span>
                <span className="heat-breadth-stat md-typescale-label-medium">
                  均涨跌 {fmtPct(breadth.avgPct)}
                </span>
              </div>
            </div>
            <div className="heat-sector">
              <div className="heat-sector-name md-typescale-label-small">板块（按板块分类）</div>
              <div className="heat-tiles">
                {boards.map((b) => (
                  <button
                    key={b.board}
                    type="button"
                    className="heat-tile no-drag"
                    style={{ ...boardHeatStyle(b.avgPct), flexGrow: b.total }}
                    title={`${b.board} 均涨跌 ${fmtPct(b.avgPct)} · 涨${b.advancers}/跌${b.decliners} · 共${b.total}只`}
                  >
                    <span className="heat-sym md-typescale-label-small">{b.board}</span>
                    <span className="heat-pct md-typescale-label-small">{fmtPct(b.avgPct)}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          fixtureSectors.map((sec) => (
            <div key={sec.name} className="heat-sector">
              <div className="heat-sector-name md-typescale-label-small">{sec.name}</div>
              <div className="heat-tiles">
                {sec.tiles.map((t) => (
                  <button
                    key={t.symbol}
                    type="button"
                    className="heat-tile no-drag"
                    style={{
                      background: heatColor(t.changePct),
                      flexGrow: t.weight,
                    }}
                    onClick={() => onSelect(t.symbol)}
                    title={`${t.name} ${fmtPct(t.changePct)}`}
                  >
                    <span className="heat-sym md-typescale-label-small">{t.symbol.replace(/\..+$/, '')}</span>
                    <span className="heat-pct md-typescale-label-small">{fmtPct(t.changePct)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))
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
