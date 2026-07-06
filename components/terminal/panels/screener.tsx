'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPct, fmtPrice, fmtVolume, mulberry32, type Quote } from '@/lib/market-data'
import { isLivePolling } from '@/lib/live-source'
import { isAShareMarketOpen } from '@/lib/sina-quote'
import {
  buildScreenerRows,
  filterScreenerRows,
  sortScreenerRows,
  type ScreenerFilterKey,
  type ScreenerRow,
  type ScreenerSortKey,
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
  { key: 'pct', label: '涨跌%' },
  { key: 'price', label: '现价' },
  { key: 'volume', label: '成交量' },
  { key: 'symbol', label: '代码' },
]

// 全市场轮询节奏：≥5s 一次，配合 /api/amarket 自身 2s 缓存，避免 ~3MB 响应被面板高频重复拉取。
const ALL_MARKET_POLL_MS = 5000

type AmarketResponse = { quotes: Quote[]; count: number; fetchedAt: number; source: string }

/** fixture 兜底路径（非实盘态）沿用原先的确定性伪随机指标，仅供演示，不冒充真数据。 */
function fixtureMetricsFor(q: Quote) {
  const r = mulberry32(
    q.symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 7),
  )
  const pe = +(12 + r() * 40).toFixed(1)
  const pct = ((q.price - q.prevClose) / q.prevClose) * 100
  const rsi = Math.min(92, Math.max(8, Math.round(50 + pct * 6 + (r() - 0.5) * 18)))
  let signal: '买入' | '卖出' | '持有'
  if (rsi < 32 && pct > -3) signal = '买入'
  else if (rsi > 70) signal = '卖出'
  else signal = '持有'
  return { pe, rsi, pct, signal }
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

  // 实盘态：全市场快照（~5200 只），非实盘：null → 渲染路径回落 fixture watchlist quotes
  const [allQuotes, setAllQuotes] = useState<Quote[] | null>(null)
  const [live, setLive] = useState(false)
  const [stale, setStale] = useState(false)
  const [fetchedAt, setFetchedAt] = useState<number | null>(null)
  // wasLiveRef 只给"开关检测"用（判断要不要清空/要不要立即触发首拉），不参与拉取节奏本身——
  // 拉取节奏完全由下面的自驱动 setTimeout 链条决定，避免依赖某个 state 闭包（此前的 bug 根因：
  // gate setInterval 里读到的 allQuotes 永远是挂载时刻的快照，导致 1s 门禁形同虚设，
  // 和 5s 回退定时器并发导致对 /api/amarket 的请求风暴）。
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
        if (!res.ok) throw new Error(`amarket ${res.status}`)
        const data = (await res.json()) as AmarketResponse
        if (cancelled) return
        setAllQuotes(data.quotes)
        setFetchedAt(data.fetchedAt)
        setLive(true)
        setStale(!isAShareMarketOpen())
      } catch {
        if (cancelled) return
        // 取数失败：保留上一批数据但标 STALE，不清空面板
        setStale(true)
      } finally {
        inFlightRef.current = false
        if (!cancelled) {
          fetchTimer = setTimeout(pollOnce, ALL_MARKET_POLL_MS)
        }
      }
    }

    // 每 1s 只检查"实盘开关"是否发生了翻转（开→拉/关→清），不驱动拉取节奏本身；
    // 拉取节奏由 pollOnce 自身的 setTimeout 链条以 ALL_MARKET_POLL_MS 自驱动。
    const gate = setInterval(() => {
      const nowLive = isLivePolling()
      if (nowLive && !wasLiveRef.current) {
        wasLiveRef.current = true
        if (fetchTimer !== null) clearTimeout(fetchTimer)
        pollOnce()
      } else if (!nowLive && wasLiveRef.current) {
        wasLiveRef.current = false
        setLive(false)
        setAllQuotes(null)
        if (fetchTimer !== null) {
          clearTimeout(fetchTimer)
          fetchTimer = null
        }
      }
    }, 1000)

    if (isLivePolling()) {
      wasLiveRef.current = true
      pollOnce()
    }

    return () => {
      cancelled = true
      clearInterval(gate)
      if (fetchTimer !== null) clearTimeout(fetchTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isLiveMode = live && allQuotes !== null
  const sourceQuotes = isLiveMode ? allQuotes! : quotes

  const rows = useMemo(() => {
    if (isLiveMode) {
      const built = buildScreenerRows(sourceQuotes)
      const filtered = filterScreenerRows(built, filter)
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
  }, [sourceQuotes, filter, sortKey, sortDir, isLiveMode])

  const countHint = isLiveMode
    ? `全市场 ${sourceQuotes.length} 只 · ${rows.length} 命中`
    : `${rows.length} / ${sourceQuotes.length}`

  return (
    <PanelShell
      icon="filter_alt"
      title="筛选器 SCR"
      hint={countHint}
      onClose={onClose}
      bodyClassName="screener-body"
      headerExtra={
        isLiveMode ? (
          <span
            className={`live-badge md-typescale-label-small ${stale ? 'is-stale' : ''}`}
            title={fetchedAt ? `数据时间 ${new Date(fetchedAt).toLocaleTimeString('zh-CN')}` : undefined}
          >
            {stale ? 'STALE' : 'LIVE'}
          </span>
        ) : undefined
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
        <table className="data-table">
          <thead>
            <tr className="md-typescale-label-medium">
              <th scope="col">代码</th>
              <th scope="col" className="num">现价</th>
              <th scope="col" className="num">涨跌%</th>
              {isLiveMode ? (
                <>
                  <th scope="col" className="num">成交量</th>
                  <th scope="col" className="num">换手率</th>
                  <th scope="col" className="num">RSI</th>
                </>
              ) : (
                <>
                  <th scope="col" className="num">市盈率</th>
                  <th scope="col" className="num">RSI</th>
                  <th scope="col" className="num">信号</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {isLiveMode
              ? (rows as ScreenerRow[]).map(({ q, pct, turnover, rsi }) => (
                  <tr key={q.symbol} onClick={() => onSelect(q.symbol)} tabIndex={0}>
                    <td>
                      <span className="cell-symbol md-typescale-label-large">{q.symbol}</span>
                      <span className="cell-name md-typescale-body-small">{q.name}</span>
                    </td>
                    <td className="num md-typescale-body-medium">{fmtPrice(q.price)}</td>
                    <td className={`num md-typescale-body-medium ${pct >= 0 ? 'value-up' : 'value-down'}`}>
                      {fmtPct(pct)}
                    </td>
                    <td className="num md-typescale-body-small">{fmtVolume(q.volume)}</td>
                    <td className="num md-typescale-body-small">{turnover === null ? '—' : `${turnover}%`}</td>
                    <td className="num md-typescale-body-small">{rsi === null ? '—' : rsi}</td>
                  </tr>
                ))
              : (rows as { q: Quote; m: ReturnType<typeof fixtureMetricsFor> }[]).map(({ q, m }) => (
                  <tr key={q.symbol} onClick={() => onSelect(q.symbol)} tabIndex={0}>
                    <td>
                      <span className="cell-symbol md-typescale-label-large">{q.symbol}</span>
                    </td>
                    <td className="num md-typescale-body-medium">{fmtPrice(q.price)}</td>
                    <td className={`num md-typescale-body-medium ${m.pct >= 0 ? 'value-up' : 'value-down'}`}>
                      {fmtPct(m.pct)}
                    </td>
                    <td className="num md-typescale-body-small">{m.pe}</td>
                    <td className="num md-typescale-body-small">
                      <span className={m.rsi < 35 ? 'value-up' : m.rsi > 68 ? 'value-down' : ''}>
                        {m.rsi}
                      </span>
                    </td>
                    <td className="num">
                      <span
                        className={`signal-badge signal-${
                          m.signal === '买入' ? 'buy' : m.signal === '卖出' ? 'sell' : 'hold'
                        }`}
                      >
                        {m.signal}
                      </span>
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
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
    w: 4,
    h: 9,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['SCR'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
