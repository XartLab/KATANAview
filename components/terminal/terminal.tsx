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
import { CommandBar } from './command-bar'
import { TickerTape } from './ticker-tape'
import { Watchlist } from './watchlist'
import { PriceChart } from './price-chart'
import { NewsFeed } from './news-feed'

export function Terminal() {
  const [quotes, setQuotes] = useState<Quote[]>(INITIAL_QUOTES)
  const [indices, setIndices] = useState<IndexQuote[]>(INITIAL_INDICES)
  const [news, setNews] = useState<NewsItem[]>(INITIAL_NEWS)
  const [selected, setSelected] = useState<string>(INITIAL_QUOTES[0].symbol)
  const [status, setStatus] = useState<string>(
    '就绪 — 输入代码后回车查看行情，输入 HELP 查看命令',
  )
  const newsIdRef = useRef(0)

  // 行情跳动
  useEffect(() => {
    const id = setInterval(() => {
      setQuotes((prev) => prev.map(tickQuote))
      setIndices((prev) => prev.map(tickIndex))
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

  const handleCommand = useCallback(
    (raw: string) => {
      const cmd = raw.trim().toUpperCase().replace(/\s+(GO|EQUITY)$/g, '')
      if (!cmd) return
      if (cmd === 'HELP' || cmd === '?') {
        setStatus(
          '命令：<代码> 或 <代码> GO 切换标的 · NEWS 新闻 · WL 自选股 · 例如 NVDA GO',
        )
        return
      }
      if (cmd === 'NEWS') {
        document.getElementById('panel-news')?.scrollIntoView({ behavior: 'smooth' })
        setStatus('NEWS — 已定位到新闻面板')
        return
      }
      if (cmd === 'WL') {
        document.getElementById('panel-watchlist')?.scrollIntoView({ behavior: 'smooth' })
        setStatus('WL — 已定位到自选股面板')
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
    [quotes],
  )

  const selectedQuote =
    quotes.find((q) => q.symbol === selected) ?? quotes[0]

  return (
    <div className="terminal">
      <CommandBar onCommand={handleCommand} />
      <TickerTape indices={indices} />
      <main className="terminal-main" aria-label="市场工作区">
        <Watchlist
          quotes={quotes}
          selected={selected}
          onSelect={(sym) => {
            setSelected(sym)
            const q = quotes.find((x) => x.symbol === sym)
            if (q) setStatus(`${q.symbol} ${q.name} — 已加载行情`)
          }}
        />
        <PriceChart quote={selectedQuote} />
        <NewsFeed news={news} />
      </main>
      <footer className="status-bar md-typescale-label-medium">
        <span className="status-dot" aria-hidden="true" />
        <span className="status-message">{status}</span>
        <span className="status-right">实时模拟行情 · 延迟 0ms</span>
      </footer>
    </div>
  )
}
