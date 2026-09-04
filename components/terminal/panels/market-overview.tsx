'use client'

/**
 * Visual hierarchy adapted from Hitheshkaranth/OpenTerminalUI, MIT licensed:
 * https://github.com/Hitheshkaranth/OpenTerminalUI
 * Data remains owned by KATANAview's market-data contract.
 */

import type { Quote } from '@/lib/market-data'
import { buildBreadthBuckets, buildMarketOverview } from '@/lib/short-term-market'
import { PanelShell } from '../panel-shell'

export function MarketOverviewPanel({ quotes, onClose }: { quotes: readonly Quote[]; onClose?: () => void }) {
  const overview = buildMarketOverview(quotes)
  const buckets = buildBreadthBuckets(quotes)
  const ranked = quotes
    .map((quote) => ({
      quote,
      changePct: quote.prevClose > 0 ? ((quote.price - quote.prevClose) / quote.prevClose) * 100 : 0,
    }))
    .sort((a, b) => b.changePct - a.changePct)
  const leaders = ranked.slice(0, 3)
  const laggards = ranked.slice(-3).reverse()
  const volumeLeaders = [...quotes].sort((a, b) => b.volume - a.volume).slice(0, 4)

  return (
    <PanelShell
      icon="monitoring"
      title="市场总览"
      hint={`${overview.total} 个标的`}
      metadata="宽度 · 动量 · 流量"
      status="SYNTHETIC FIXTURE · SNAPSHOT"
      onClose={onClose}
      density="dense"
      bodyClassName="market-overview-body"
    >
      <div className="market-overview-kpis" role="list" aria-label="市场宽度摘要">
        <div className="market-overview-kpi" role="listitem"><span>上涨</span><strong className="value-up">{overview.advancers}</strong></div>
        <div className="market-overview-kpi" role="listitem"><span>下跌</span><strong className="value-down">{overview.decliners}</strong></div>
        <div className="market-overview-kpi" role="listitem"><span>平均涨跌</span><strong>{overview.avgPct.toFixed(2)}%</strong></div>
        <div className="market-overview-kpi" role="listitem"><span>涨停 / 跌停</span><strong><span className="value-up">{overview.limitUp}</span> / <span className="value-down">{overview.limitDown}</span></strong></div>
      </div>
      <div className="market-overview-grid">
        <section className="market-overview-section" aria-labelledby="market-overview-leaders">
          <h3 id="market-overview-leaders">涨幅靠前</h3>
          {leaders.map(({ quote, changePct }) => (
            <div className="market-overview-row" key={`leader-${quote.symbol}`}>
              <span><strong>{quote.symbol}</strong><small>{quote.name}</small></span>
              <strong className={changePct >= 0 ? 'value-up' : 'value-down'}>{changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%</strong>
            </div>
          ))}
        </section>
        <section className="market-overview-section" aria-labelledby="market-overview-laggards">
          <h3 id="market-overview-laggards">跌幅靠前</h3>
          {laggards.map(({ quote, changePct }) => (
            <div className="market-overview-row" key={`laggard-${quote.symbol}`}>
              <span><strong>{quote.symbol}</strong><small>{quote.name}</small></span>
              <strong className={changePct >= 0 ? 'value-up' : 'value-down'}>{changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%</strong>
            </div>
          ))}
        </section>
      </div>
      <div className="market-overview-section market-overview-volume">
        <h3>成交量观察</h3>
        <div className="market-overview-volume-list">
          {volumeLeaders.map((quote) => (
            <div className="market-overview-volume-row" key={quote.symbol}>
              <span>{quote.symbol}</span>
              <span className="market-overview-volume-bar"><i style={{ width: `${Math.min(100, Math.max(8, (quote.volume / (volumeLeaders[0]?.volume || 1)) * 100))}%` }} /></span>
              <strong>{(quote.volume / 1_000_000).toFixed(1)}M</strong>
            </div>
          ))}
        </div>
      </div>
      <div className="market-overview-buckets" aria-label="涨跌幅分布">
        <div className="market-overview-subheading">涨跌幅分布</div>
        {buckets.map((bucket) => (
          <div className="market-overview-bucket" key={bucket.label}>
            <span>{bucket.label}</span>
            <span className={bucket.min >= 0 ? 'value-up' : bucket.max <= 0 ? 'value-down' : ''}>{bucket.count}</span>
            <span className="market-overview-ratio"><i style={{ width: `${Math.min(100, bucket.ratio)}%` }} /></span>
            <small>{bucket.ratio.toFixed(1)}%</small>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}

export const MARKET_OVERVIEW_SPEC = {
  type: 'marketoverview',
  component: MarketOverviewPanel,
  meta: {
    label: '市场总览',
    icon: 'monitoring',
    w: 12,
    h: 10,
    minW: 4,
    minH: 6,
    lane: { tier: 'WARM', transport: 'amarket', mode: 'SNAPSHOT' },
  },
  commands: ['MKTOV'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
} as const
