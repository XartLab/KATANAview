// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@katana-ui/react'
import { QuoteCard, sortRows, Watchlist, type WatchlistRow, type WatchlistSort } from '@katana-ui/react/quotes'
import type { Trade } from '@katanaview/chart'
import { BTC_PERP, ETH_PERP } from '@katanaview/ledger/testing'
import type { Quote24h } from '@katanaview/market/instruments'
import { Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { openSourceIds } from '../../src/connections/connect/connection'
import {
  loadDirectory,
  useDirectory,
  useLiveQuotes,
  useServiceSources,
} from '../../src/connections/sources/data-sources'
import { liveSourceFor } from '../../src/connections/sources/sources'
import { usePanelHost } from '../../src/panels/kit/host'
import { homeList, toggleSymbol, watchlistSymbols } from '../../src/panels/kit/symbol/watchlists'
import { SymbolSearch } from '../../src/shell/menus/SymbolSearch'
import './journey-watch.css'

const contracts = [BTC_PERP, ETH_PERP]
const refs: string[] = contracts.map((s) => s.ref)
type Selection = { symbol: string; onSelect: (ref: string) => void }
type Book = { print: (ref: string, price: number, amount: number) => void }
type Ticks = ReadonlyMap<string, readonly number[]>
const Prices = createContext<{ quotes: ReadonlyMap<string, Quote24h>; ticks: Ticks }>({
  quotes: new Map(),
  ticks: new Map(),
})

// 沿用 trade-series.ts 的同毫秒成交边界（2026-12-23）。价格相同的下一笔也能撮合。
export function journeyTape(book: Book, ref: string) {
  let time = -1
  const ids = new Set<string>()
  return (trades: readonly Pick<Trade, 'id' | 'time' | 'price' | 'amount'>[]) => {
    const prices: number[] = []
    for (const trade of trades) {
      if (
        !Number.isFinite(trade.price) ||
        trade.price <= 0 ||
        !Number.isFinite(trade.time) ||
        trade.time < time ||
        !Number.isFinite(trade.amount) ||
        trade.amount <= 0
      )
        continue
      if (trade.time > time) {
        time = trade.time
        ids.clear()
      }
      if (ids.has(trade.id)) continue
      ids.add(trade.id)
      book.print(ref, trade.price, trade.amount)
      prices.push(trade.price)
    }
    return prices
  }
}

function useConnections() {
  const host = usePanelHost()
  return useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
}

// 两个合约同属币安。24h 报价没有成交时间，只供展示。逐笔订阅独立于图表和自选的显隐。
export function JourneyPrices({ book, children }: { book: Book; children: ReactNode }) {
  const connections = useConnections()
  const live = useLiveQuotes(refs, connections, true)
  // 币安的资金费率可能先到，等首次有效的 ticker，不能把占位的 0 当成交价。
  const quotes = useMemo(
    () =>
      new Map([...live].filter(([, q]) => Number.isFinite(q.last) && q.last > 0 && Number.isFinite(q.changePercent))),
    [live],
  )
  useServiceSources()
  const feed = liveSourceFor(BTC_PERP.ref, connections)?.feed()
  const tapes = useMemo(() => refs.map((ref) => ({ ref, receive: journeyTape(book, ref) })), [book])
  const [ticks, setTicks] = useState<Ticks>(() => new Map())
  useEffect(() => {
    let active = true
    const stops = tapes.map(({ ref, receive }) =>
      feed?.subscribeTrades?.(
        { symbol: ref },
        (batch) => {
          if (!active) return
          const next = receive(batch)
          // 迷你图只保留最近 60 笔，与卡片下方的口径一致。
          if (next.length) setTicks((prev) => new Map(prev).set(ref, [...(prev.get(ref) ?? []), ...next].slice(-60)))
        },
        (live) => {
          if (live || !active) return
          setTicks((prev) => {
            const next = new Map(prev)
            next.delete(ref)
            return next
          })
        },
      ),
    )
    return () => {
      active = false
      for (const stop of stops) stop?.()
      setTicks(new Map())
    }
  }, [feed, tapes])
  return <Prices value={{ quotes, ticks }}>{children}</Prices>
}

function useList() {
  const host = usePanelHost()
  const list = useSelector(host.store, (state) => homeList(state.prefs.watchlists))
  const members = watchlistSymbols(list)
  const toggle = (ref: string) => host.watchlistAction(toggleSymbol(list, ref).action)
  return { members, toggle }
}

// 与工作台共用搜索、键盘导航和焦点恢复。目录只开放白板网关支持的合约。
export function JourneyPicker({ symbol, onSelect, onClose }: Selection & { onClose: () => void }) {
  const { members, toggle } = useList()
  const connections = useConnections()
  const directory = useDirectory(connections)
  const { quotes } = useContext(Prices)
  const dialog = useMemo(() => ({ type: 'instruments', mode: 'switch', symbol }) as const, [symbol])
  const [unavailable, setUnavailable] = useState(false)
  const explain = () => setUnavailable(true)
  const choices = useMemo(() => {
    if (!directory) return null
    const instruments = directory.instruments.filter((item) => refs.includes(item.ref))
    return {
      ...directory,
      instruments,
      byRef: new Map(instruments.map((i) => [i.ref, i])),
      quotes: new Map(quotes),
    }
  }, [directory, quotes])
  if (unavailable)
    return (
      <Dialog open onOpenChange={onClose}>
        <DialogContent>
          <DialogTitle>白板行情范围</DialogTitle>
          <DialogDescription>此处只看币安 BTC 和 ETH 永续。请在工作台管理连接或设置公式。</DialogDescription>
          <Button onClick={() => setUnavailable(false)}>返回品种搜索</Button>
        </DialogContent>
      </Dialog>
    )
  return (
    <SymbolSearch
      dialog={dialog}
      directory={choices}
      market="general"
      favorites={contracts.filter((s) => members.includes(s.ref)).map((s) => s.base)}
      onFavorite={(base) => {
        const contract = contracts.find((s) => s.base === base)
        if (contract) toggle(contract.ref)
      }}
      canCompare={false}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onConnect={explain}
      onAddConnection={explain}
      onFormula={explain}
      onRetry={(source) => loadDirectory(connections, true, source)}
      onPick={(ref) => {
        if (!refs.includes(ref)) return
        if (!members.includes(ref)) toggle(ref)
        onSelect(ref)
        onClose()
      }}
    />
  )
}

const labels = {
  list: '币安 USDT 永续自选',
  columns: { symbol: '品种', last: '最新价', chg: '涨跌', chgPct: '24h 涨跌' },
  flag: (row: WatchlistRow) => '从自选移除 ' + row.symbol,
  empty: '暂无匹配的自选',
}

export function JourneyWatch({ symbol, onSelect }: Selection) {
  const { members, toggle } = useList()
  const { ticks, quotes } = useContext(Prices)
  const [search, setSearch] = useState('')
  const [picking, setPicking] = useState(false)
  const [sort, setSort] = useState<WatchlistSort | null>(null)
  const marker = useId()
  const current = contracts.find((s) => s.ref === symbol)
  const price = (ref: string) => ticks.get(ref)?.at(-1) ?? quotes.get(ref)?.last
  const visible = contracts.filter((s) => members.includes(s.ref) && s.ref.includes(search.trim().toUpperCase()))
  const rows: WatchlistRow[] = []
  const pending = []
  for (const contract of visible) {
    const { ref, base } = contract
    const quote = quotes.get(ref)
    const last = price(ref)
    if (!quote || !last) {
      pending.push(contract)
      continue
    }
    rows.push({
      id: ref,
      symbol: base,
      flagged: true,
      last,
      change: Number.NaN,
      changePct: quote.changePercent,
    })
  }
  const active = sortRows(rows, sort).findIndex((row) => row.id === symbol)
  const spark = ticks.get(symbol)
  return (
    <section className="journey-watch" aria-label="自选行情">
      <header>
        <strong>自选</strong>
        <span>币安 · USDT 永续</span>
        <Button variant="ghost" size="icon" aria-label="添加品种" title="添加品种" onClick={() => setPicking(true)}>
          <Plus size={16} />
        </Button>
      </header>
      <Input
        size="sm"
        type="search"
        placeholder="筛选自选"
        aria-label="筛选自选"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && visible.length === 1) onSelect(visible[0].ref)
          if (e.key === 'Escape') setSearch('')
        }}
      />
      <div className="journey-watch-table">
        {rows.length > 0 && (
          <Watchlist
            rows={rows}
            labels={labels}
            sort={sort}
            onSortChange={setSort}
            onSelect={({ id }) => onSelect(id)}
            onFlag={({ id }) => toggle(id)}
          />
        )}
        {active >= 0 && (
          <motion.span
            aria-hidden="true"
            key={symbol}
            layoutId={marker}
            layout="position"
            className="journey-watch-active"
            style={{ top: 'calc(var(--watch-head) + var(--watch-row) * ' + active + ')' }}
          />
        )}
        {pending.map(({ ref, base }) => (
          <div className="journey-watch-pending" key={ref} data-current={ref === symbol}>
            <Button variant="ghost" size="sm" onClick={() => onSelect(ref)}>
              {base} · {price(ref) ?? '等待行情'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => toggle(ref)} aria-label={'从自选移除 ' + base}>
              移除
            </Button>
          </div>
        ))}
        {!visible.length && <p role="status">{members.length ? labels.empty : '自选为空'}</p>}
      </div>
      {members.length < contracts.length && (
        <div className="journey-watch-add">
          {contracts
            .filter((s) => !members.includes(s.ref))
            .map(({ ref, base }) => (
              <Button
                key={ref}
                size="sm"
                variant="ghost"
                onClick={() => {
                  toggle(ref)
                  setSearch('')
                }}
              >
                <Plus size={12} />
                {base}
              </Button>
            ))}
        </div>
      )}
      {current && (
        <QuoteCard
          key={symbol}
          name={current.base + '/USDT'}
          symbol="永续 · 24h"
          last={price(symbol)}
          changePct={quotes.get(symbol)?.changePercent}
          formatPrice={(value) => value.toFixed(current.tickSize.split('.')[1].length)}
          spark={spark && spark.length > 1 ? spark : undefined}
          labels={{ spark: current.base + ' 最新成交走势' }}
          footer={spark ? '最近 ' + spark.length + ' 笔成交' : '等待实时成交'}
        />
      )}
      {picking && (
        <JourneyPicker
          symbol={symbol}
          onSelect={(ref) => {
            setSearch('')
            onSelect(ref)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  )
}
