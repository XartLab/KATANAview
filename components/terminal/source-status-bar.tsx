'use client'

// SourceStatusBar —— 顶部系统状态条：数据源 / 案例 / 协议 / 序列 / 回放速率 / 质量
// 消费 lib/kd-feed.ts 的 subscribeFeedStatus（签名冻结），seq 随主时钟跳动。
// 系统状态色调（蓝青），非品牌金色——与 command-bar 右侧时钟并列，占用此前的空白区。

import { useEffect, useState } from 'react'
import { fmtPrice } from '@/lib/market-data'
import { formatFeedSourceLabel, getFeedStatus, subscribeFeedStatus, type FeedStatus } from '@/lib/kd-feed'
import { getLiveQuoteSource } from '@/lib/live-source'
import {
  formatBinanceLastUpdated,
  useBinanceL2,
} from '@/lib/use-binance-l2'
import { useBinanceQuote } from '@/lib/use-binance-quote'

export function SourceStatusBar({ caseId, symbol }: { caseId: string; symbol?: string }) {
  const [status, setStatus] = useState<FeedStatus>(() => getFeedStatus())
  const l2 = useBinanceL2(symbol ?? '', 20)
  const quote = useBinanceQuote(symbol ?? '')
  const compactSymbol = symbol?.trim().toUpperCase().replace(/[-_/]/g, '') ?? ''
  const isAShare = /^\d{6}\.(SS|SZ|BJ)$/i.test(symbol?.trim() ?? '')
  const isBinance = l2.binanceSymbol !== null || (compactSymbol.endsWith('USDT') && quote.status === 'UNSUPPORTED')
  const ashareSource = getLiveQuoteSource()

  useEffect(() => {
    return subscribeFeedStatus(setStatus)
  }, [])

  return (
    <div className="kd-source-status" role="status" aria-label="数据源状态">
      <span className="kd-source-seg kd-source-mode">
        <md-icon aria-hidden="true">sensors</md-icon>
        SOURCE {isBinance ? 'BINANCE USDS-M' : isAShare ? `A-SHARE LIVE · ${(ashareSource ?? 'NO SOURCE').toUpperCase()} · ${status.quality}` : formatFeedSourceLabel(status)}
      </span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg">CASE {caseId}</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg">PROTO {isBinance ? 'public read-only quote + L2' : status.protocol}</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg kd-source-seq num">SEQ {status.seq}</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg">CLOCK {status.clock.toFixed(1)}x</span>
      <span className="kd-source-sep" aria-hidden="true">·</span>
      <span className="kd-source-seg kd-source-quality">
        QUALITY {isBinance ? l2.status : status.quality}
      </span>
      {(isBinance || isAShare) && status.mode !== 'FIXTURE PLAYBACK' && (
        <>
          <span className="kd-source-sep" aria-hidden="true">·</span>
          <span className="kd-source-seg">LANES {formatFeedSourceLabel(status)}</span>
        </>
      )}
      {isBinance && (
        <>
          <span className="kd-source-sep" aria-hidden="true">·</span>
          <span className={`kd-source-seg kd-source-quality${quote.status === 'LIVE' ? '' : ' is-stale'}`} title={quote.error?.message}>
            BINANCE QUOTE {quote.status}
          </span>
          <span className="kd-source-sep" aria-hidden="true">·</span>
          <span className="kd-source-seg">
            PRICE {quote.quote ? fmtPrice(quote.quote.price) : '—'}
          </span>
          <span className="kd-source-sep" aria-hidden="true">·</span>
          <span className={`kd-source-seg kd-source-quality${l2.status === 'LIVE' ? '' : ' is-stale'}`}>
            REAL L2 {l2.status}
          </span>
          <span className="kd-source-sep" aria-hidden="true">·</span>
          <span className="kd-source-seg" title={l2.reason}>
            LAST UPDATED {formatBinanceLastUpdated(l2.lastUpdated)}
          </span>
        </>
      )}
    </div>
  )
}
