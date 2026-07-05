'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import {
  alignToTick,
  inferTick,
  seedProfile,
  seedDomLevels,
  type DomLevel,
} from '@/lib/orderflow-data'
import { subscribeLane, type DomFrame } from '@/lib/kd-feed'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

// 每侧档位数（ATAS 默认通常显示 15-20 档）
const LEVELS = 14

type DomRow = {
  key: string
  side: 'ask' | 'bid'
  price: number
  ask: DomLevel   // ask 侧数据（卖方挂单）
  bid: DomLevel   // bid 侧数据（买方挂单）
  profile: number
  isBest: boolean
}

function fmtChg(n: number): string {
  if (n === 0) return ''
  return (n > 0 ? '+' : '') + n.toLocaleString('en-US')
}

function fmtK(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(0) + 'K'
  return String(n)
}

export function OrderBookPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const tick = inferTick(quote.price)
  const decimals = tick < 0.01 ? 3 : tick < 1 ? 2 : 0

  const [askLevels, setAskLevels] = useState<DomLevel[]>(() =>
    seedDomLevels(quote.symbol + ':ask', LEVELS),
  )
  const [bidLevels, setBidLevels] = useState<DomLevel[]>(() =>
    seedDomLevels(quote.symbol + ':bid', LEVELS),
  )
  const profile = useMemo(
    () => seedProfile(quote.symbol, LEVELS * 2),
    [quote.symbol],
  )
  const [lastTrade, setLastTrade] = useState<{ price: number; side: 'buy' | 'sell' } | null>(null)
  // DOM 阶梯的价格锚点：kd-feed 'dom' lane 的 DomFrame.mid 是 tape/footprint/quote 共享的同一份
  // st.mid（见 lib/kd-feed.ts SymbolState），首帧（kd-feed 尚未 tick）落回 quote.price 兜底。
  // 铁律：不可锚定 quote.price 本身随时间推进——它由 terminal.tsx 的独立 tickQuote 驱动，
  // 与 kd-feed 内部 st.mid 是两条不同的随机游走，长期运行会与 tape/footprint 的价格基准分叉。
  const [midAnchor, setMidAnchor] = useState<number | null>(null)
  const symRef = useRef(quote.symbol)

  // 切换标的时重置到确定性首帧（SSR-safe），随后由 kd-feed 'dom' lane 接管跳动
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      setAskLevels(seedDomLevels(quote.symbol + ':ask', LEVELS))
      setBidLevels(seedDomLevels(quote.symbol + ':bid', LEVELS))
      setLastTrade(null)
      setMidAnchor(null)
    }
  }, [quote.symbol])

  // 订阅 kd-feed 'dom' lane：单一主时钟推进挂单量 + 最新成交高亮 + 价格锚点
  useEffect(() => {
    const unsub = subscribeLane(quote.symbol, 'dom', (frame) => {
      const f = frame as DomFrame
      setAskLevels(f.askLevels)
      setBidLevels(f.bidLevels)
      setMidAnchor(f.mid)
      const buy = Math.random() < 0.5
      setLastTrade({ price: buy ? f.mid + f.spread : f.mid, side: buy ? 'buy' : 'sell' })
    })
    return unsub
  }, [quote.symbol])

  const { rows, maxAskSize, maxBidSize, maxProfile, spread, imbalance } = useMemo(() => {
    const base = alignToTick(midAnchor ?? quote.price, tick)
    const round = (p: number) => +p.toFixed(decimals)

    // 每行同时携带 ask 侧和 bid 侧数据，按价格从高到低排列
    // ask 档：卖方挂单（价格高于盘口，index 0 = 卖一，最靠近盘口）
    // bid 档：买方挂单（价格低于等于盘口，index 0 = 买一）
    const domRows: DomRow[] = []
    for (let i = LEVELS - 1; i >= 0; i--) {
      // ask 侧，从最远到最近（因为我们要最高价在最上面）
      domRows.push({
        key: `ask-${i}`,
        side: 'ask',
        price: round(base + tick * (i + 1)),
        ask: askLevels[i] ?? { size: 0, today: 0, chg: 0 },
        bid: { size: 0, today: 0, chg: 0 },
        profile: profile[LEVELS - 1 - i] ?? 0,
        isBest: i === 0,
      })
    }
    for (let i = 0; i < LEVELS; i++) {
      domRows.push({
        key: `bid-${i}`,
        side: 'bid',
        price: round(base - tick * i),
        ask: { size: 0, today: 0, chg: 0 },
        bid: bidLevels[i] ?? { size: 0, today: 0, chg: 0 },
        profile: profile[LEVELS + i] ?? 0,
        isBest: i === 0,
      })
    }

    const maxAskSize = Math.max(1, ...askLevels.map((l) => l.size))
    const maxBidSize = Math.max(1, ...bidLevels.map((l) => l.size))
    const maxProfile = Math.max(1, ...profile)
    const bidSum = bidLevels.reduce((x, l) => x + l.size, 0)
    const askSum = askLevels.reduce((x, l) => x + l.size, 0)

    return {
      rows: domRows,
      maxAskSize,
      maxBidSize,
      maxProfile,
      spread: round(base + tick) - round(base),
      imbalance: bidSum / (bidSum + askSum),
    }
  }, [askLevels, bidLevels, profile, midAnchor, quote.price, tick, decimals])

  const bidPct = (imbalance * 100).toFixed(0)
  const askPct = ((1 - imbalance) * 100).toFixed(0)

  return (
    <PanelShell
      icon="reorder"
      title="市场深度 DOM"
      hint={quote.symbol}
      headerExtra={
        <span className="dom-spread md-typescale-label-small">
          价差 {spread.toFixed(decimals)}
        </span>
      }
      onClose={onClose}
      bodyClassName="dom-body"
    >
      {/* 列标题：对齐 ATAS 截图 Orders/Today/Price/Ask Chg/Buys/Bid Chg/分布 */}
      <div className="dom-head md-typescale-label-small" aria-hidden="true">
        <span className="dom-col-orders">挂单</span>
        <span className="dom-col-today">今日量</span>
        <span className="dom-col-chg dom-col-chg-ask">变化</span>
        <span className="dom-col-price">价格</span>
        <span className="dom-col-chg dom-col-chg-bid">变化</span>
        <span className="dom-col-today">今日量</span>
        <span className="dom-col-orders">挂单</span>
        <span className="dom-col-dist">分布</span>
      </div>

      <div className="dom-ladder" role="grid" aria-label={`${quote.symbol} 盘口深度`}>
        {rows.map((r, idx) => {
          const prevRow = rows[idx - 1]
          const showSpread = prevRow?.side === 'ask' && r.side === 'bid'
          const isLast = lastTrade && Math.abs(lastTrade.price - r.price) < tick / 2
          // 深度热度条宽度
          const askBarW = r.side === 'ask'
            ? `${Math.min(100, (r.ask.size / maxAskSize) * 100).toFixed(1)}%`
            : '0%'
          const bidBarW = r.side === 'bid'
            ? `${Math.min(100, (r.bid.size / maxBidSize) * 100).toFixed(1)}%`
            : '0%'
          const profW = `${Math.min(100, (r.profile / maxProfile) * 100).toFixed(1)}%`

          const chgAsk = r.side === 'ask' ? r.ask.chg : 0
          const chgBid = r.side === 'bid' ? r.bid.chg : 0

          return (
            <div key={r.key}>
              {showSpread && (
                <div className="dom-spread-row" aria-hidden="true">
                  <span className="dom-spread-label md-typescale-label-small">
                    价差 {spread.toFixed(decimals)}
                  </span>
                </div>
              )}
              <div
                className={[
                  'dom-row',
                  r.side === 'ask' ? 'is-ask' : 'is-bid',
                  r.isBest ? 'is-best' : '',
                  isLast ? 'is-last' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                role="row"
              >
                {/* Ask 侧挂单量 — 深度条叠底 */}
                <span className="dom-cell dom-col-orders dom-cell-ask">
                  {r.side === 'ask' && (
                    <>
                      <span className="dom-depth-bar dom-depth-bar-ask" style={{ width: askBarW }} />
                      <span className="dom-cell-val">{r.ask.size.toLocaleString('en-US')}</span>
                    </>
                  )}
                </span>

                {/* Ask 今日量 */}
                <span className="dom-cell dom-col-today dom-cell-ask">
                  {r.side === 'ask' && (
                    <span className="dom-cell-val dim">{fmtK(r.ask.today)}</span>
                  )}
                </span>

                {/* Ask Chg */}
                <span className={`dom-cell dom-col-chg dom-col-chg-ask ${chgAsk > 0 ? 'chg-pos' : chgAsk < 0 ? 'chg-neg' : ''}`}>
                  {r.side === 'ask' && chgAsk !== 0 && (
                    <span className="dom-cell-val">{fmtChg(chgAsk)}</span>
                  )}
                </span>

                {/* 价格（中间锚点） */}
                <span
                  className={`dom-cell dom-col-price ${r.side === 'ask' ? 'value-down' : 'value-up'}`}
                >
                  {fmtPrice(r.price)}
                  {isLast && (
                    <span
                      className={`dom-last-dot ${lastTrade!.side === 'buy' ? 'is-buy' : 'is-sell'}`}
                      aria-hidden="true"
                    />
                  )}
                </span>

                {/* Bid Chg */}
                <span className={`dom-cell dom-col-chg dom-col-chg-bid ${chgBid > 0 ? 'chg-pos' : chgBid < 0 ? 'chg-neg' : ''}`}>
                  {r.side === 'bid' && chgBid !== 0 && (
                    <span className="dom-cell-val">{fmtChg(chgBid)}</span>
                  )}
                </span>

                {/* Bid 今日量 */}
                <span className="dom-cell dom-col-today dom-cell-bid">
                  {r.side === 'bid' && (
                    <span className="dom-cell-val dim">{fmtK(r.bid.today)}</span>
                  )}
                </span>

                {/* Bid 挂单量 — 深度条叠底 */}
                <span className="dom-cell dom-col-orders dom-cell-bid">
                  {r.side === 'bid' && (
                    <>
                      <span className="dom-depth-bar dom-depth-bar-bid" style={{ width: bidBarW }} />
                      <span className="dom-cell-val">{r.bid.size.toLocaleString('en-US')}</span>
                    </>
                  )}
                </span>

                {/* 成交量分布直方图 */}
                <span className="dom-cell dom-col-dist">
                  <span className="dom-prof-bar" style={{ width: profW }} />
                </span>
              </div>
            </div>
          )
        })}
      </div>

      {/* 底部买卖失衡条 */}
      <div className="dom-imbalance" aria-label="买卖挂单失衡">
        <span className="dom-imb-bid" style={{ width: `${bidPct}%` }} />
        <span className="dom-imb-ask" style={{ width: `${askPct}%` }} />
        <span className="dom-imb-label md-typescale-label-small">
          买 {bidPct}% · 卖 {askPct}%
        </span>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ORDER_BOOK_SPEC: PanelSpec<'orderbook'> = {
  type: 'orderbook',
  component: OrderBookPanel,
  meta: {
    label: '盘口深度 DOM',
    icon: 'reorder',
    w: 3,
    h: 16,
    minW: 2,
    minH: 10,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['DEPTH', 'DOM', 'OB'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
