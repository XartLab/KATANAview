'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { genTrades, inferTick, type TradePrint } from '@/lib/orderflow-data'
import { PanelShell } from '../panel-shell'

const MAX_ROWS = 44 // 保留的逐笔行数
const BLOCK_SIZE = 100 // 大宗成交阈值（高亮）

export function TapePanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const tick = inferTick(quote.price)
  // 初始 useState 用 seqStart=0 生成 0..MAX_ROWS-1，流入 id 必须从 MAX_ROWS 起，避免 key 碰撞
  const seqRef = useRef(MAX_ROWS)
  const biasRef = useRef(0)
  const symRef = useRef(quote.symbol)
  const [prints, setPrints] = useState<TradePrint[]>(() =>
    genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
  )

  // 切换标的时重置
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      seqRef.current = MAX_ROWS
      biasRef.current = 0
      setPrints(
        genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
      )
    }
  }, [quote.symbol, quote.price, tick])

  // 逐笔成交流入
  useEffect(() => {
    const id = setInterval(() => {
      // 买卖倾向做惯性随机游走，制造成串主动买/卖
      biasRef.current = Math.max(
        -1,
        Math.min(1, biasRef.current + (Math.random() - 0.5) * 0.6),
      )
      const count = 1 + Math.floor(Math.random() * 4)
      const fresh = genTrades(
        quote.symbol + ':tape',
        quote.price,
        tick,
        seqRef.current,
        count,
        biasRef.current,
      )
      seqRef.current += count
      setPrints((prev) => [...fresh.reverse(), ...prev].slice(0, MAX_ROWS))
    }, 620)
    return () => clearInterval(id)
  }, [quote.symbol, quote.price, tick])

  const { maxSize, buyRatio, tradesPerMin } = useMemo(() => {
    const maxSize = Math.max(1, ...prints.map((p) => p.size))
    const buys = prints.filter((p) => p.side === 'buy').length
    const buyRatio = prints.length ? buys / prints.length : 0.5
    // 粗略速率：近 MAX_ROWS 笔约覆盖的窗口
    return { maxSize, buyRatio, tradesPerMin: prints.length }
  }, [prints])

  return (
    <PanelShell
      icon="receipt_long"
      title="逐笔成交 TAPE"
      hint={quote.symbol}
      headerExtra={
        <span className="tape-imb md-typescale-label-small" aria-label="主动买卖占比">
          <span className="value-up">买 {(buyRatio * 100).toFixed(0)}%</span>
          <span className="tape-imb-sep">·</span>
          <span className="value-down">卖 {((1 - buyRatio) * 100).toFixed(0)}%</span>
        </span>
      }
      onClose={onClose}
      bodyClassName="tape-body"
    >
      <div className="tape-head md-typescale-label-small" aria-hidden="true">
        <span>时间</span>
        <span className="num">价格</span>
        <span className="num">手数</span>
        <span className="tape-col-dir">方向</span>
      </div>
      <div className="tape-scroll" role="log" aria-label={`${quote.symbol} 逐笔成交`}>
        {prints.map((p) => {
          const buy = p.side === 'buy'
          const block = p.size >= BLOCK_SIZE
          const w = `${Math.min(100, (p.size / maxSize) * 100)}%`
          return (
            <div
              key={p.id}
              className={`tape-row ${buy ? 'is-buy' : 'is-sell'} ${block ? 'is-block' : ''}`}
              role="row"
            >
              <span
                className="tape-size-bar"
                style={{ width: w }}
                aria-hidden="true"
              />
              <span className="tape-time num md-typescale-label-small">{p.time}</span>
              <span className={`tape-price num ${buy ? 'value-up' : 'value-down'}`}>
                {fmtPrice(p.price)}
              </span>
              <span className="tape-qty num">{p.size.toLocaleString('en-US')}</span>
              <span className="tape-dir" aria-label={buy ? '主动买' : '主动卖'}>
                <md-icon aria-hidden="true">
                  {buy ? 'arrow_upward' : 'arrow_downward'}
                </md-icon>
              </span>
            </div>
          )
        })}
      </div>
      <div className="tape-foot md-typescale-label-small" aria-hidden="true">
        <span>窗口 {tradesPerMin} 笔</span>
        <span>大宗 ≥ {BLOCK_SIZE} 手高亮</span>
      </div>
    </PanelShell>
  )
}
