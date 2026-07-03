'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  INITIAL_INDICES,
  INITIAL_NEWS,
  INITIAL_QUOTES,
  NEWS_POOL,
  tickIndex,
  tickQuote,
  type IndexQuote,
  type NewsItem,
  type Quote,
} from '@/lib/market-data'
import {
  PREDICTION_MARKETS,
  tickPrediction,
  type PredictionMarket,
} from '@/lib/terminal-data'
import { CommandBar } from './command-bar'
import { TickerTape } from './ticker-tape'
import {
  Dashboard,
  DEFAULT_PANELS,
  PANEL_META,
  type PanelInstance,
  type PanelType,
} from './dashboard'

const LS_PANELS = 'terminal-panels-v2'

// 命令 → 面板类型
const COMMAND_PANELS: Record<string, PanelType> = {
  WL: 'watchlist',
  GP: 'chart',
  CHART: 'chart',
  OB: 'orderbook',
  DOM: 'orderbook',
  DEPTH: 'orderbook',
  TAPE: 'tape',
  TS: 'tape',
  TIME: 'tape',
  FP: 'footprint',
  FOOT: 'footprint',
  FLOW: 'footprint',
  NEWS: 'news',
  SCR: 'screener',
  OPT: 'options',
  OMON: 'options',
  AI: 'ai',
  PM: 'prediction',
  TRADE: 'order',
  PORT: 'order',
  ALRT: 'alerts',
  HMAP: 'heatmap',
  LHM: 'liquidity',
  LHMAP: 'liquidity',
  BOOKMAP: 'liquidity',
}

export function Terminal() {
  const [quotes, setQuotes] = useState<Quote[]>(INITIAL_QUOTES)
  const [indices, setIndices] = useState<IndexQuote[]>(INITIAL_INDICES)
  const [news, setNews] = useState<NewsItem[]>(INITIAL_NEWS)
  const [predictions, setPredictions] = useState<PredictionMarket[]>(PREDICTION_MARKETS)
  const [selected, setSelected] = useState<string>(INITIAL_QUOTES[0].symbol)
  const [panels, setPanels] = useState<PanelInstance[]>(DEFAULT_PANELS)
  const [status, setStatus] = useState<string>(
    '就绪 — 拖动面板标题可移动、右下角可缩放 · 输入代码或功能命令（HELP 查看）',
  )
  const newsIdRef = useRef(0)

  // 载入已保存的面板集合
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LS_PANELS)
      if (saved) {
        const parsed = JSON.parse(saved) as PanelInstance[]
        if (Array.isArray(parsed) && parsed.length) setPanels(parsed)
      }
    } catch {
      /* ignore */
    }
  }, [])

  // 行情跳动
  useEffect(() => {
    const id = setInterval(() => {
      setQuotes((prev) => prev.map(tickQuote))
      setIndices((prev) => prev.map(tickIndex))
      setPredictions((prev) => prev.map(tickPrediction))
    }, 1500)
    return () => clearInterval(id)
  }, [])

  // 新闻滚动推送
  useEffect(() => {
    const id = setInterval(() => {
      setNews((prev) => {
        const pool = NEWS_POOL[newsIdRef.current % NEWS_POOL.length]
        newsIdRef.current += 1
        const now = new Date()
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
        const item: NewsItem = {
          ...pool,
          id: `live-${newsIdRef.current}`,
          time,
        }
        return [item, ...prev].slice(0, 18)
      })
    }, 9000)
    return () => clearInterval(id)
  }, [])

  const addPanel = useCallback((type: PanelType) => {
    const id = `${type}-${Date.now()}`
    setPanels((prev) => [...prev, { id, type }])
    setStatus(`已添加面板：${PANEL_META[type].label}`)
  }, [])

  const resetLayout = useCallback(() => {
    try {
      localStorage.removeItem('terminal-layout-v2')
      localStorage.removeItem(LS_PANELS)
    } catch {
      /* ignore */
    }
    window.location.reload()
  }, [])

  const handleCommand = useCallback(
    (raw: string) => {
      const cmd = raw.trim().toUpperCase().replace(/\s+(GO|EQUITY)$/g, '')
      if (!cmd) return
      if (cmd === 'HELP' || cmd === '?') {
        setStatus(
          '命令：<代码> 切换标的 · OB/DOM 盘口深度 · TAPE/TS 逐笔成交 · FP/FLOW 足迹图 · SCR 筛选器 · OPT 期权链 · AI 分析 · PM 预测市场 · TRADE 交易 · ALRT 告警 · HMAP 热力图 · NEWS 资讯',
        )
        return
      }
      if (COMMAND_PANELS[cmd]) {
        addPanel(COMMAND_PANELS[cmd])
        return
      }
      const match = quotes.find(
        (q) =>
          q.symbol.toUpperCase() === cmd ||
          q.symbol.toUpperCase().startsWith(cmd + '.'),
      )
      if (match) {
        setSelected(match.symbol)
        setStatus(`${match.symbol} ${match.name} — 已加载行情`)
      } else {
        setStatus(`未找到代码 "${cmd}" — 可用代码见自选股列表，或输入 HELP`)
      }
    },
    [quotes, addPanel],
  )

  const selectedQuote = quotes.find((q) => q.symbol === selected) ?? quotes[0]

  const onSelect = useCallback(
    (sym: string) => {
      setSelected(sym)
      setQuotes((prev) => {
        const q = prev.find((x) => x.symbol === sym)
        if (q) setStatus(`${q.symbol} ${q.name} — 已加载行情`)
        return prev
      })
    },
    [],
  )

  return (
    <div className="terminal">
      <CommandBar
        onCommand={handleCommand}
        onAddPanel={addPanel}
        onReset={resetLayout}
      />
      <TickerTape indices={indices} />
      <main className="terminal-main" aria-label="市场工作区">
        <Dashboard
          ctx={{ quotes, indices, news, predictions, selectedQuote, onSelect }}
          panels={panels}
          setPanels={setPanels}
        />
      </main>
      <footer className="status-bar md-typescale-label-medium">
        <span className="status-dot" aria-hidden="true" />
        <span className="status-message">{status}</span>
        <span className="status-right">
          实时模拟行情 · {panels.length} 个面板 · 延迟 0ms
        </span>
      </footer>
    </div>
  )
}
