'use client'

// PanelType: 'flowsummary'
// PANEL_META: { label: '订单流摘要', icon: 'insights', w: 12, h: 3, minW: 6, minH: 2 }
// command: 'OFS'
// category: 行情
// Quote-bound compact horizontal strip — spread / bid-ask imbalance / delta / cvd /
// 支持的实时标的由真实逐笔流派生；fixture/replay 明确标注并继续使用 kd-feed。

import { useEffect, useMemo, useState } from 'react'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { inferTick } from '@/lib/orderflow-data'
import { subscribeOrderflowSummary, type OrderflowSummary } from '@/lib/kd-feed'
import { summarizeRealOrderflow, useOrderflowTrades } from '@/lib/orderflow-live'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import { PanelShell } from '../panel-shell'
import styles from './flow-summary.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

export function FlowSummaryPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const decimals = inferTick(quote.price) < 0.01 ? 3 : inferTick(quote.price) < 1 ? 2 : 0
  const liveTrades = useOrderflowTrades(quote.symbol)
  const l2State = useBinanceL2(quote.symbol)
  const realOrderflow = liveTrades.source !== null
  const [fixtureSummary, setFixtureSummary] = useState<OrderflowSummary | null>(null)

  useEffect(() => {
    queueMicrotask(() => setFixtureSummary(null))
    if (realOrderflow) return
    const unsub = subscribeOrderflowSummary(quote.symbol, setFixtureSummary)
    return unsub
  }, [quote.symbol, realOrderflow])
  const realSummary = useMemo(
    () =>
      liveTrades.source
        ? summarizeRealOrderflow(
            liveTrades.trades,
            l2State.live && l2State.snapshot ? l2State.snapshot : null,
            liveTrades.source,
          )
        : null,
    [liveTrades.source, liveTrades.trades, l2State.live, l2State.snapshot],
  )
  const summary = realOrderflow ? realSummary : fixtureSummary
  const bidPct =
    summary?.bidImbalancePct === null || summary?.bidImbalancePct === undefined
      ? null
      : Math.round(summary.bidImbalancePct)
  const askPct = bidPct === null ? null : 100 - bidPct
  const deltaUp = (summary?.delta ?? 0) >= 0
  const cvdUp = (summary?.cvd ?? 0) >= 0

  return (
    <PanelShell
      icon="insights"
      title="订单流摘要"
      hint={quote.symbol}
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div
        className={`flow-summary-source ${realOrderflow ? `is-${liveTrades.status.toLowerCase()}` : 'is-fixture'}`}
        role="status"
        title={liveTrades.error?.message}
        data-summary-source={realSummary?.source ?? (realOrderflow ? liveTrades.source : 'kd-feed')}
        data-summary-provenance={realSummary?.provenance ?? (realOrderflow ? 'REAL_TRADE_PENDING' : 'FIXTURE')}
        data-summary-timestamp={realSummary?.timestamp ?? undefined}
      >
        {realOrderflow
          ? `${liveTrades.status} · ${liveTrades.source}${liveTrades.trades.length === 0 ? ' · NO REAL DATA' : ''}`
          : 'FIXTURE PLAYBACK · kd-feed'}
      </div>
      <div className={styles.strip} role="row" aria-label={`${quote.symbol} 订单流摘要`}>
        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>价差</span>
          <span className={`${styles.v} num md-typescale-body-medium`}>
            {summary?.spread === null || summary?.spread === undefined ? '--' : summary.spread.toFixed(decimals)}
          </span>
        </div>

        <div className={`${styles.stat} ${styles.imbalanceStat}`}>
          <span className={`${styles.k} md-typescale-label-small`}>盘口失衡</span>
          <div className={styles.imbalanceBar} aria-hidden="true">
            <span className={styles.imbalanceBid} style={{ width: `${bidPct ?? 0}%` }} />
            <span className={styles.imbalanceAsk} style={{ width: `${askPct ?? 0}%` }} />
          </div>
          <span className={`${styles.imbalanceLabels} md-typescale-body-small`}>
            <span className="value-up">买 {bidPct === null ? '—' : `${bidPct}%`}</span>
            <span className="value-down">卖 {askPct === null ? '—' : `${askPct}%`}</span>
          </span>
        </div>

        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>Delta(当根)</span>
          <span className={`${styles.v} num md-typescale-body-medium ${deltaUp ? 'value-up' : 'value-down'}`}>
            {summary ? `${deltaUp ? '+' : ''}${fmtVolume(Math.abs(summary.delta))}` : '--'}
          </span>
        </div>

        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>CVD</span>
          <span className={`${styles.v} num md-typescale-body-medium ${cvdUp ? 'value-up' : 'value-down'}`}>
            {summary ? `${cvdUp ? '+' : ''}${fmtVolume(Math.abs(summary.cvd))}` : '--'}
          </span>
        </div>

        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>主动买</span>
          <span className={`${styles.v} num md-typescale-body-medium ${(summary?.aggressorBuyPct ?? 50) >= 50 ? 'value-up' : 'value-down'}`}>
            {summary ? `${summary.aggressorBuyPct.toFixed(0)}%` : '--'}
          </span>
        </div>

        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>POC</span>
          <span className={`${styles.v} num md-typescale-body-medium`}>
            {summary ? fmtPrice(summary.poc) : '--'}
          </span>
        </div>

        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>VWAP</span>
          <span className={`${styles.v} num md-typescale-body-medium`}>
            {summary ? fmtPrice(summary.vwap) : '--'}
          </span>
        </div>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FLOW_SUMMARY_SPEC: PanelSpec<'flowsummary'> = {
  type: 'flowsummary',
  component: FlowSummaryPanel,
  meta: {
    label: '订单流摘要',
    icon: 'insights',
    w: 12,
    h: 3,
    minW: 6,
    minH: 2,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['OFS'],
  quoteBound: true,
  multiInstance: false,
  settings: [],
}
