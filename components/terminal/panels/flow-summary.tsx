'use client'

// PanelType: 'flowsummary'
// PANEL_META: { label: '订单流摘要', icon: 'insights', w: 12, h: 3, minW: 6, minH: 2 }
// command: 'OFS'
// category: 行情
// Quote-bound compact horizontal strip — spread / bid-ask imbalance / delta / cvd /
// aggressor buy% / POC / VWAP. Values live from kd-feed subscribeOrderflowSummary.

import { useEffect, useState } from 'react'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { inferTick } from '@/lib/orderflow-data'
import { subscribeOrderflowSummary, type OrderflowSummary } from '@/lib/kd-feed'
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
  const [summary, setSummary] = useState<OrderflowSummary | null>(null)

  useEffect(() => {
    setSummary(null)
    const unsub = subscribeOrderflowSummary(quote.symbol, setSummary)
    return unsub
  }, [quote.symbol])

  const bidPct = summary ? Math.round(summary.bidImbalancePct) : 50
  const askPct = 100 - bidPct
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
      <div className={styles.strip} role="row" aria-label={`${quote.symbol} 订单流摘要`}>
        <div className={styles.stat}>
          <span className={`${styles.k} md-typescale-label-small`}>价差</span>
          <span className={`${styles.v} num md-typescale-body-medium`}>
            {summary ? summary.spread.toFixed(decimals) : '--'}
          </span>
        </div>

        <div className={`${styles.stat} ${styles.imbalanceStat}`}>
          <span className={`${styles.k} md-typescale-label-small`}>盘口失衡</span>
          <div className={styles.imbalanceBar} aria-hidden="true">
            <span className={styles.imbalanceBid} style={{ width: `${bidPct}%` }} />
            <span className={styles.imbalanceAsk} style={{ width: `${askPct}%` }} />
          </div>
          <span className={`${styles.imbalanceLabels} md-typescale-body-small`}>
            <span className="value-up">买 {bidPct}%</span>
            <span className="value-down">卖 {askPct}%</span>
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
