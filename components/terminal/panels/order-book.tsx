'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import {
  alignToTick,
  inferTick,
  seedProfile,
  seedSizes,
  walkSizes,
} from '@/lib/orderflow-data'
import { PanelShell } from '../panel-shell'

const LEVELS = 11 // 每侧档位数

type Row = {
  key: string
  side: 'ask' | 'bid'
  price: number
  size: number
  profile: number
  best: boolean
}

export function OrderBookPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const tick = inferTick(quote.price)
  const [askSizes, setAskSizes] = useState<number[]>(() =>
    seedSizes(quote.symbol + ':ask', LEVELS),
  )
  const [bidSizes, setBidSizes] = useState<number[]>(() =>
    seedSizes(quote.symbol + ':bid', LEVELS),
  )
  // 全阶梯的成交量分布（asks + bids 共 2*LEVELS 行，index 0 = 最高价）
  const profile = useMemo(
    () => seedProfile(quote.symbol, LEVELS * 2),
    [quote.symbol],
  )
  const [lastTrade, setLastTrade] = useState<{ price: number; side: 'buy' | 'sell' } | null>(null)
  const symRef = useRef(quote.symbol)
  const stepRef = useRef(0)

  // 切换标的时重置阶梯
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      setAskSizes(seedSizes(quote.symbol + ':ask', LEVELS))
      setBidSizes(seedSizes(quote.symbol + ':bid', LEVELS))
      setLastTrade(null)
    }
  }, [quote.symbol])

  // 挂单侵蚀/补充 + 模拟最新成交打在盘口
  useEffect(() => {
    const id = setInterval(() => {
      stepRef.current += 1
      const s = stepRef.current
      setAskSizes((a) => walkSizes(a, (hash(quote.symbol) ^ (s * 40503)) >>> 0))
      setBidSizes((b) => walkSizes(b, (hash(quote.symbol) ^ (s * 19349)) >>> 0))
      const base = alignToTick(quote.price, tick)
      const buy = Math.random() < 0.5
      setLastTrade({ price: buy ? base + tick : base, side: buy ? 'buy' : 'sell' })
    }, 550)
    return () => clearInterval(id)
  }, [quote.symbol, quote.price, tick])

  const { rows, maxSize, maxProfile, spread, imbalance } = useMemo(() => {
    const base = alignToTick(quote.price, tick)
    const decimals = tick < 0.01 ? 3 : tick < 1 ? 2 : 0
    const round = (p: number) => +p.toFixed(decimals)

    const askRows: Row[] = []
    for (let i = 0; i < LEVELS; i++) {
      askRows.push({
        key: `ask-${i}`,
        side: 'ask',
        price: round(base + tick * (i + 1)),
        size: askSizes[i] ?? 0,
        profile: profile[LEVELS - 1 - i] ?? 0,
        best: i === 0,
      })
    }
    const bidRows: Row[] = []
    for (let i = 0; i < LEVELS; i++) {
      bidRows.push({
        key: `bid-${i}`,
        side: 'bid',
        price: round(base - tick * i),
        size: bidSizes[i] ?? 0,
        profile: profile[LEVELS + i] ?? 0,
        best: i === 0,
      })
    }
    // 顶部为最高卖档 → 盘口 → 最低买档
    const ordered = [...askRows].reverse().concat(bidRows)
    const maxSize = Math.max(
      1,
      ...askSizes.slice(0, LEVELS),
      ...bidSizes.slice(0, LEVELS),
    )
    const maxProfile = Math.max(1, ...profile)
    const bidSum = bidSizes.reduce((x, y) => x + y, 0)
    const askSum = askSizes.reduce((x, y) => x + y, 0)
    const imbalance = bidSum / (bidSum + askSum) // 0..1，偏买
    return {
      rows: ordered,
      maxSize,
      maxProfile,
      spread: round(base + tick) - round(base),
      imbalance,
    }
  }, [askSizes, bidSizes, profile, quote.price, tick])

  const decimals = tick < 0.01 ? 3 : tick < 1 ? 2 : 0

  return (
    <PanelShell
      icon="reorder"
      title="盘口深度 DOM"
      hint={quote.symbol}
      headerExtra={
        <span className="dom-spread md-typescale-label-small" aria-label="买卖价差">
          点差 {spread.toFixed(decimals)}
        </span>
      }
      onClose={onClose}
      bodyClassName="dom-body"
    >
      <div className="dom-head md-typescale-label-small" aria-hidden="true">
        <span className="dom-col-bidsize">买量</span>
        <span className="dom-col-depth">深度</span>
        <span className="dom-col-price">价格</span>
        <span className="dom-col-depth">深度</span>
        <span className="dom-col-asksize">卖量</span>
        <span className="dom-col-prof">分布</span>
      </div>

      <div className="dom-ladder" role="grid" aria-label={`${quote.symbol} 盘口阶梯`}>
        {rows.map((r, idx) => {
          const prevSide = rows[idx - 1]?.side
          const showSpread = prevSide === 'ask' && r.side === 'bid'
          const isLast = lastTrade && Math.abs(lastTrade.price - r.price) < tick / 2
          const w = `${Math.min(100, (r.size / maxSize) * 100)}%`
          const pw = `${Math.min(100, (r.profile / maxProfile) * 100)}%`
          return (
            <div key={r.key} role="row" style={{ display: 'contents' }}>
              {showSpread && (
                <div className="dom-spread-row" role="row" aria-hidden="true">
                  <span />
                  <span className="dom-spread-label md-typescale-label-small">
                    价差 {spread.toFixed(decimals)}
                  </span>
                  <span />
                </div>
              )}
              <div
                className={`dom-row ${r.side === 'ask' ? 'is-ask' : 'is-bid'} ${
                  r.best ? 'is-best' : ''
                } ${isLast ? 'is-last' : ''}`}
                role="row"
              >
                {/* 买量 */}
                <span className="dom-cell dom-bidsize num">
                  {r.side === 'bid' ? r.size.toLocaleString('en-US') : ''}
                </span>
                {/* 买方深度条（右对齐，向价格生长） */}
                <span className="dom-cell dom-depth dom-depth-bid">
                  {r.side === 'bid' && (
                    <span className="dom-bar dom-bar-bid" style={{ width: w }} />
                  )}
                </span>
                {/* 价格 */}
                <span
                  className={`dom-cell dom-price num ${
                    r.side === 'ask' ? 'value-down' : 'value-up'
                  }`}
                >
                  {fmtPrice(r.price)}
                  {isLast && (
                    <span
                      className={`dom-last-dot ${lastTrade!.side === 'buy' ? 'is-buy' : 'is-sell'}`}
                      aria-hidden="true"
                    />
                  )}
                </span>
                {/* 卖方深度条（左对齐，向价格生长） */}
                <span className="dom-cell dom-depth dom-depth-ask">
                  {r.side === 'ask' && (
                    <span className="dom-bar dom-bar-ask" style={{ width: w }} />
                  )}
                </span>
                {/* 卖量 */}
                <span className="dom-cell dom-asksize num">
                  {r.side === 'ask' ? r.size.toLocaleString('en-US') : ''}
                </span>
                {/* 成交量分布 */}
                <span className="dom-cell dom-prof">
                  <span className="dom-prof-bar" style={{ width: pw }} />
                </span>
              </div>
            </div>
          )
        })}
      </div>

      {/* 买卖失衡条 */}
      <div className="dom-imbalance" aria-label="买卖挂单失衡">
        <span
          className="dom-imb-bid"
          style={{ width: `${(imbalance * 100).toFixed(1)}%` }}
        />
        <span
          className="dom-imb-ask"
          style={{ width: `${((1 - imbalance) * 100).toFixed(1)}%` }}
        />
        <span className="dom-imb-label md-typescale-label-small">
          买 {(imbalance * 100).toFixed(0)}% · 卖 {((1 - imbalance) * 100).toFixed(0)}%
        </span>
      </div>
    </PanelShell>
  )
}

function hash(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
