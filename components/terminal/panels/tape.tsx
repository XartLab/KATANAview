'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { genTrades, inferTick, type TradePrint } from '@/lib/orderflow-data'
import { subscribeLane, type TapeFrame } from '@/lib/kd-feed'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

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
  const symRef = useRef(quote.symbol)
  const [prints, setPrints] = useState<TradePrint[]>(() =>
    genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
  )

  // 切换标的时重置到确定性首帧（SSR-safe），随后由 kd-feed 'tape' lane 接管跳动
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      setPrints(
        genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
      )
    }
  }, [quote.symbol, quote.price, tick])

  // 订阅 kd-feed 'tape' lane：单一主时钟产出新逐笔成交，追加到滚动缓冲
  useEffect(() => {
    const unsub = subscribeLane(quote.symbol, 'tape', (frame) => {
      const f = frame as TapeFrame
      if (f.prints.length === 0) return
      setPrints((prev) => [...f.prints.slice().reverse(), ...prev].slice(0, MAX_ROWS))
    })
    return unsub
  }, [quote.symbol])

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

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const TAPE_SPEC: PanelSpec<'tape'> = {
  type: 'tape',
  component: TapePanel,
  meta: {
    label: '逐笔成交 TAPE',
    icon: 'receipt_long',
    w: 2,
    h: 16,
    minW: 2,
    minH: 8,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['TAPE', 'TIME', 'TS'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
